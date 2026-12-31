import type { DayflowDB } from '../../../core/db/database';
import { rwTransaction } from '../../../core/db/transaction';
import { TaskRepository } from '../repositories/task.repository';
import { ProjectRepository } from '../repositories/project.repository';
import { stampCreate, stampUpdate, stampDelete } from '../../../core/sync/meta';
import type { Task, Project } from '../domain/schemas';
import {
  addDays,
  validateTask,
  wouldCreateCircularDependency,
  ProjectHasTasksError,
  CircularDependencyError,
  getNextSortOrder,
  reorderTasks,
  getTodayKey,
} from '../domain/rules';
import type { RecurrenceRule } from '../../../core/calendar/recurrence';
import { expandRecurrence } from '../../../core/calendar/expander';
import type { DateKey, ID } from '../../../core/domain/types';

/**
 * Planning service — write orchestration for tasks and projects.
 * Enforces business rules, manages transactions, stamps sync metadata.
 */
type Extra = Pick<
  Task,
  | 'estimate'
  | 'start'
  | 'section'
  | 'important'
  | 'urgent'
  | 'low'
  | 'archived'
  | 'paused'
  | 'top'
  | 'rank'
  | 'checklist'
  | 'reminders'
  | 'customReminder'
  | 'dismissed'
  | 'template'
  | 'anchor'
  | 'series'
>;
type ProjectExtra = Pick<Project, 'description' | 'sections' | 'favorite' | 'start' | 'target'>;
export function nextDates(task: Task) {
  const { recurrence: rule, dueDate } = task;
  if (!rule || !dueDate) return [];
  const anchor = task.anchor ?? dueDate;
  return expandRecurrence(rule, anchor, {
    startKey: rule.count ? anchor : dueDate,
    endKey: addDays(
      dueDate,
      (rule.freq === 'yearly' ? 367 : rule.freq === 'monthly' ? 32 : rule.freq === 'weekly' ? 7 : 1) *
        rule.interval *
        7,
    ),
  })
    .filter((d) => d > dueDate && (!rule.until || d <= rule.until))
    .slice(0, 6);
}
export class PlanningService {
  private taskRepo: TaskRepository;
  private projectRepo: ProjectRepository;

  constructor(private readonly db: DayflowDB) {
    this.taskRepo = new TaskRepository(db.table('tasks'));
    this.projectRepo = new ProjectRepository(db.table('projects'));
  }

  async workspace() {
    const [tasks, projects, prefs] = await Promise.all([
      this.taskRepo.getAll(),
      this.projectRepo.getAll(),
      this.db.table('settings').get('planner.ui'),
    ]);
    return {
      tasks,
      projects,
      prefs: (prefs?.value ?? {}) as { mode?: string; first?: number; jalali?: boolean },
    };
  }
  async preferences(value: { mode?: string; first?: number; jalali?: boolean }) {
    await this.db.table('settings').put({ key: 'planner.ui', value });
  }
  async swap(left: Task, right: Task) {
    await rwTransaction(this.db, ['tasks'], async () => {
      const list = (await this.taskRepo.getAll()).sort(
        (a, b) => (a.rank ?? a.sortOrder) - (b.rank ?? b.sortOrder) || a.createdAt - b.createdAt,
      );
      const i = list.findIndex((t) => t.id === left.id),
        j = list.findIndex((t) => t.id === right.id);
      if (i < 0 || j < 0) return;
      [list[i], list[j]] = [list[j]!, list[i]!];
      const updates = list.flatMap((task, rank) =>
        (task.rank ?? task.sortOrder) === rank ? [] : [{ ...task, ...stampUpdate(task), rank }],
      );
      await this.db.table('tasks').bulkPut(updates);
    });
  }
  async editSeries(task: Task, patch: Parameters<PlanningService['updateTask']>[1], scope: string) {
    await rwTransaction(this.db, ['tasks'], async () => {
      if (scope === 'one' && task.recurrence) {
        const template =
          task.template ??
          JSON.stringify(
            Object.fromEntries(Object.keys(patch).map((k) => [k, task[k as keyof Task] ?? null])),
          );
        await this.updateTask(task.id, {
          ...patch,
          template,
          anchor: task.anchor ?? task.dueDate ?? undefined,
          recurrence: task.recurrence,
        });
        return;
      }
      if ((scope === 'series' || scope === 'future') && task.series) {
        for (const t of await this.taskRepo.getAll())
          if (
            t.series === task.series &&
            t.id !== task.id &&
            (scope === 'series' || t.createdAt > task.createdAt)
          ) {
            const { dueDate, planDate, anchor, ...common } = patch;
            await this.updateTask(t.id, common);
          }
      }
      await this.updateTask(task.id, { ...patch, template: undefined });
    });
  }
  // ===== Project Operations =====

  /**
   * Create a new project.
   */
  async createProject(
    input: ProjectExtra & {
      name: string;
      color?: string;
      icon?: string;
    },
  ): Promise<Project> {
    const projects = await this.projectRepo.getActive();
    const sortOrder = getNextSortOrder(projects.map((p) => ({ sortOrder: p.sortOrder }) as Task));

    const project: Project = {
      ...stampCreate(),
      ...input,
      name: input.name,
      color: input.color ?? '#3b82f6',
      icon: input.icon ?? '📁',
      sortOrder,
      archivedAt: null,
    };

    await this.projectRepo.put(project);
    return project;
  }

  /**
   * Update a project.
   */
  async updateProject(
    id: ID,
    updates: ProjectExtra & Partial<Pick<Project, 'name' | 'color' | 'icon'>>,
  ): Promise<Project> {
    const existing = await this.projectRepo.get(id);
    if (!existing) throw new Error(`Project ${id} not found`);

    const updated: Project = {
      ...existing,
      ...updates,
      ...stampUpdate(existing),
    };

    await this.projectRepo.put(updated);
    return updated;
  }

  /**
   * Archive a project (soft delete).
   */
  async archiveProject(id: ID): Promise<void> {
    const existing = await this.projectRepo.get(id);
    if (!existing) throw new Error(`Project ${id} not found`);

    const updated: Project = {
      ...existing,
      archivedAt: Date.now(),
      ...stampUpdate(existing),
    };

    await this.projectRepo.put(updated);
  }

  /**
   * Unarchive a project.
   */
  async unarchiveProject(id: ID): Promise<void> {
    const existing = await this.projectRepo.get(id);
    if (!existing) throw new Error(`Project ${id} not found`);

    const updated: Project = {
      ...existing,
      archivedAt: null,
      ...stampUpdate(existing),
    };

    await this.projectRepo.put(updated);
  }

  /**
   * Delete a project (tombstone). Fails if project has tasks.
   */
  async deleteProject(id: ID): Promise<void> {
    const existing = await this.projectRepo.get(id);
    if (!existing) throw new Error(`Project ${id} not found`);

    // Check for tasks
    const taskCount = await this.taskRepo.countOpenInProject(id);
    if (taskCount > 0) {
      throw new ProjectHasTasksError(id, taskCount);
    }

    const tombstoned: Project = {
      ...existing,
      ...stampDelete(existing),
    };

    await this.projectRepo.delete(tombstoned);
  }

  /**
   * Reorder projects after drag and drop.
   */
  async reorderProjects(projectId: ID, newIndex: number): Promise<void> {
    const projects = await this.projectRepo.getActive();
    const sortedProjects = [...projects].sort((a, b) => a.sortOrder - b.sortOrder);

    const projectIndex = sortedProjects.findIndex((p) => p.id === projectId);
    if (projectIndex === -1) return;

    // Remove from old position
    const [moved] = sortedProjects.splice(projectIndex, 1);
    // Insert at new position
    sortedProjects.splice(newIndex, 0, moved!);

    // Update sort orders
    await rwTransaction(this.db, ['projects'], async () => {
      for (let i = 0; i < sortedProjects.length; i++) {
        const project = sortedProjects[i]!;
        if (project.sortOrder !== i) {
          const updated: Project = {
            ...project,
            sortOrder: i,
            ...stampUpdate(project),
          };
          await this.projectRepo.put(updated);
        }
      }
    });
  }

  // ===== Task Operations =====

  /**
   * Create a new task.
   */
  async createTask(
    input: Extra & {
      title: string;
      projectId?: ID | null;
      parentId?: ID | null;
      priority?: 0 | 1 | 2 | 3;
      dueDate?: DateKey | null;
      dueTime?: string;
      planDate?: DateKey | null;
      recurrence?: RecurrenceRule;
      notes?: string;
      tags?: string[];
    },
  ): Promise<Task> {
    // Validate business rules
    validateTask(input);

    // Check circular dependency if parentId is set
    if (input.parentId) {
      const allTasks = await this.taskRepo.getAll();
      if (wouldCreateCircularDependency('new-task', input.parentId, allTasks)) {
        throw new CircularDependencyError('new-task', input.parentId);
      }
    }

    // Calculate sort order
    let sortOrder = 0;
    if (input.projectId) {
      const projectTasks = await this.taskRepo.getByProject(input.projectId);
      sortOrder = getNextSortOrder(projectTasks);
    } else if (input.parentId) {
      const siblings = await this.taskRepo.getSubtasks(input.parentId);
      sortOrder = getNextSortOrder(siblings);
    } else {
      const inboxTasks = await this.taskRepo.getInbox();
      sortOrder = getNextSortOrder(inboxTasks);
    }

    const task: Task = {
      ...stampCreate(),
      ...input,
      title: input.title,
      projectId: input.projectId ?? null,
      parentId: input.parentId ?? null,
      status: 'open',
      priority: input.priority ?? 0,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime,
      planDate: input.planDate ?? null,
      recurrence: input.recurrence,
      notes: input.notes,
      tags: input.tags ?? [],
      completedAt: null,
      sortOrder,
    };

    await this.taskRepo.put(task);
    return task;
  }

  /**
   * Update a task.
   */
  async updateTask(
    id: ID,
    updates: Extra &
      Partial<
        Pick<
          Task,
          | 'title'
          | 'projectId'
          | 'parentId'
          | 'priority'
          | 'dueDate'
          | 'dueTime'
          | 'planDate'
          | 'recurrence'
          | 'notes'
          | 'tags'
        >
      >,
  ): Promise<Task> {
    const existing = await this.taskRepo.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);

    // Validate the update
    validateTask({ ...existing, ...updates }, existing);

    // Check circular dependency if changing parentId
    if (updates.parentId !== undefined && updates.parentId !== existing.parentId) {
      if (updates.parentId) {
        const allTasks = await this.taskRepo.getAll();
        if (wouldCreateCircularDependency(id, updates.parentId, allTasks)) {
          throw new CircularDependencyError(id, updates.parentId);
        }
      }
    }

    const updated: Task = {
      ...existing,
      ...updates,
      ...stampUpdate(existing),
    };

    await this.taskRepo.put(updated);
    return updated;
  }

  /**
   * Complete a task. If recurring, materializes the next occurrence.
   */
  async completeTask(id: ID, skip = false): Promise<Task> {
    return rwTransaction(this.db, ['tasks'], async () => {
      const existing = await this.taskRepo.get(id);
      if (!existing) throw new Error(`Task ${id} not found`);

      if (existing.status === 'done') return existing;
      if (existing.paused && existing.recurrence) throw new Error('Resume recurrence before completion');
      const now = Date.now();
      const completed: Task = {
        ...existing,
        status: 'done',
        completedAt: now,
        skipped: skip,
        ...stampUpdate(existing),
      };

      await this.taskRepo.put(completed);

      if (existing.recurrence && existing.dueDate && !existing.nextId) {
        const nextDate = nextDates(existing)[0];
        if (nextDate) {
          const next: Task = {
            ...existing,
            ...(existing.template
              ? Object.fromEntries(
                  Object.entries(JSON.parse(existing.template)).map(([k, v]) => [
                    k,
                    v === null && !['projectId', 'parentId', 'planDate'].includes(k) ? undefined : v,
                  ]),
                )
              : {}),
            ...stampCreate(),
            series: existing.series ?? existing.id,
            anchor: existing.anchor ?? existing.dueDate,
            dueDate: nextDate,
            planDate: null,
            completedAt: null,
            status: 'open',
            top: false,
            rank: undefined,
            customReminder: undefined,
            dismissed: [],
            template: undefined,
          };
          next.checklist = next.checklist?.map((item) => ({ ...item, done: false }));
          completed.nextId = next.id;
          completed.series = next.series;
          await this.taskRepo.put(next);
          await this.taskRepo.put(completed);
        }
      }
      return completed;
    });
  }

  /**
   * Uncomplete a task.
   */
  async uncompleteTask(id: ID): Promise<Task> {
    const existing = await this.taskRepo.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);

    const updated: Task = {
      ...existing,
      status: 'open',
      completedAt: null,
      skipped: false,
      ...stampUpdate(existing),
    };

    await this.taskRepo.put(updated);
    return updated;
  }

  /**
   * Delete a task (tombstone).
   */
  async deleteTask(id: ID): Promise<void> {
    const existing = await this.taskRepo.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);

    // Also tombstone all subtasks
    await rwTransaction(this.db, ['tasks'], async () => {
      const tombstoned: Task = {
        ...existing,
        ...stampDelete(existing),
      };
      await this.taskRepo.delete(tombstoned);

      // Recursively delete subtasks
      const subtasks = await this.taskRepo.getSubtasks(id);
      for (const subtask of subtasks) {
        await this.deleteTask(subtask.id);
      }
    });
  }

  /**
   * Add a task to today's plan.
   */
  async planTaskForToday(id: ID): Promise<Task> {
    const existing = await this.taskRepo.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);

    const updated: Task = {
      ...existing,
      planDate: getTodayKey(),
      ...stampUpdate(existing),
    };

    await this.taskRepo.put(updated);
    return updated;
  }

  /**
   * Remove a task from daily plan.
   */
  async unplanTask(id: ID): Promise<Task> {
    const existing = await this.taskRepo.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);

    const updated: Task = {
      ...existing,
      planDate: null,
      ...stampUpdate(existing),
    };

    await this.taskRepo.put(updated);
    return updated;
  }

  /**
   * Reorder tasks within their container (project, parent, or inbox).
   */
  async reorderTasks(taskId: ID, newIndex: number): Promise<void> {
    const task = await this.taskRepo.get(taskId);
    if (!task) throw new Error(`Task ${taskId} not found`);

    // Get sibling tasks
    let siblings: Task[];
    if (task.projectId) {
      siblings = await this.taskRepo.getByProject(task.projectId);
    } else if (task.parentId) {
      siblings = await this.taskRepo.getSubtasks(task.parentId);
    } else {
      siblings = await this.taskRepo.getInbox();
    }

    const updates = reorderTasks(siblings, taskId, newIndex);

    if (updates.size > 0) {
      await rwTransaction(this.db, ['tasks'], async () => {
        for (const [id, sortOrder] of updates) {
          const existing = await this.taskRepo.get(id);
          if (existing) {
            const updated: Task = {
              ...existing,
              sortOrder,
              ...stampUpdate(existing),
            };
            await this.taskRepo.put(updated);
          }
        }
      });
    }
  }

  /**
   * Move a task to a different project.
   */
  async moveTaskToProject(taskId: ID, projectId: ID | null): Promise<Task> {
    const existing = await this.taskRepo.get(taskId);
    if (!existing) throw new Error(`Task ${taskId} not found`);

    // Cannot move a subtask to a project
    if (existing.parentId) {
      throw new Error('Cannot move a subtask to a project. Remove parent first.');
    }

    // Calculate new sort order
    let sortOrder = 0;
    if (projectId) {
      const projectTasks = await this.taskRepo.getByProject(projectId);
      sortOrder = getNextSortOrder(projectTasks);
    } else {
      const inboxTasks = await this.taskRepo.getInbox();
      sortOrder = getNextSortOrder(inboxTasks);
    }

    const updated: Task = {
      ...existing,
      projectId,
      sortOrder,
      ...stampUpdate(existing),
    };

    await this.taskRepo.put(updated);
    return updated;
  }

  /**
   * Duplicate a task.
   */
  async duplicateTask(id: ID, suffix = '(copy)'): Promise<Task> {
    const existing = await this.taskRepo.get(id);
    if (!existing) throw new Error(`Task ${id} not found`);

    const duplicate: Task = {
      ...existing,
      ...stampCreate(),
      nextId: undefined,
      series: undefined,
      top: false,
      archived: false,
      dismissed: [],
      skipped: false,
      title: `${existing.title} ${suffix}`,
      projectId: existing.projectId,
      parentId: existing.parentId,
      status: 'open',
      priority: existing.priority,
      dueDate: existing.dueDate,
      dueTime: existing.dueTime,
      planDate: null, // Don't duplicate plan date
      recurrence: existing.recurrence,
      notes: existing.notes,
      tags: [...existing.tags],
      completedAt: null,
      sortOrder: existing.sortOrder + 1,
    };

    await this.taskRepo.put(duplicate);
    return duplicate;
  }

  /**
   * Bulk complete tasks.
   */
  async bulkCompleteTasks(ids: ID[]): Promise<void> {
    await rwTransaction(this.db, ['tasks'], async () => {
      for (const id of ids) {
        await this.completeTask(id);
      }
    });
  }

  /**
   * Bulk delete tasks.
   */
  async bulkDeleteTasks(ids: ID[]): Promise<void> {
    await rwTransaction(this.db, ['tasks'], async () => {
      for (const id of ids) {
        await this.deleteTask(id);
      }
    });
  }
}
