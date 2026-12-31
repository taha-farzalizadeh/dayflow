import { liveQuery } from 'dexie';
import type { DayflowDB } from '../../../core/db/database';
import { TaskRepository } from '../repositories/task.repository';
import {
  isTaskOverdue,
  isTaskDueToday,
  isTaskUpcoming,
  isTaskPlannedToday,
  buildTaskTree,
  flattenTaskTree,
  calculateCompletionRate,
  getTodayKey,
  getWeekBounds,
  addDays,
} from '../domain/rules';
import type { Task } from '../domain/schemas';
import type { DateKey, ID } from '../../../core/domain/types';

/**
 * Task queries — pure read models with liveQuery reactivity.
 * No business logic, just data transformations and filtering.
 */
export class TaskQueries {
  private taskRepo: TaskRepository;

  constructor(private readonly db: DayflowDB) {
    this.taskRepo = new TaskRepository(db.table('tasks'));
  }

  /**
   * Get all inbox tasks (no project, no parent).
   */
  inbox() {
    return liveQuery(() => this.taskRepo.getInbox());
  }

  /**
   * Get today's tasks (due today or planned for today).
   */
  today(tz = 'UTC') {
    return liveQuery(async () => {
      const today = getTodayKey(tz);
      const [dueTasks, plannedTasks] = await Promise.all([
        this.taskRepo.getOpenDueBy(today),
        this.taskRepo.getPlannedForDate(today),
      ]);

      // Merge and deduplicate
      const taskMap = new Map<ID, Task>();
      for (const task of dueTasks) {
        if (task.dueDate === today) {
          taskMap.set(task.id, task);
        }
      }
      for (const task of plannedTasks) {
        taskMap.set(task.id, task);
      }

      return Array.from(taskMap.values()).sort((a, b) => {
        // Sort by: priority desc, dueTime asc, sortOrder asc
        if (a.priority !== b.priority) return b.priority - a.priority;
        if (a.dueTime && b.dueTime) return a.dueTime.localeCompare(b.dueTime);
        if (a.dueTime) return -1;
        if (b.dueTime) return 1;
        return a.sortOrder - b.sortOrder;
      });
    });
  }

  /**
   * Get overdue tasks.
   */
  overdue(tz = 'UTC') {
    return liveQuery(async () => {
      const today = getTodayKey(tz);
      const tasks = await this.taskRepo.getByStatus('open');
      return tasks
        .filter(t => isTaskOverdue(t, today))
        .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
    });
  }

  /**
   * Get upcoming tasks (next 7 days).
   */
  upcoming(tz = 'UTC', days = 7) {
    return liveQuery(async () => {
      const today = getTodayKey(tz);
      const endDate = addDays(today, days);
      const tasks = await this.taskRepo.getOpenInDateRange(today, endDate);
      
      return tasks
        .filter(t => isTaskUpcoming(t, today, days))
        .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
    });
  }

  /**
   * Get completed tasks.
   */
  completed(limit = 50) {
    return liveQuery(() => this.taskRepo.getRecentlyCompleted(limit));
  }

  /**
   * Get tasks for a specific project.
   */
  byProject(projectId: ID) {
    return liveQuery(async () => {
      const tasks = await this.taskRepo.getByProject(projectId);
      const tree = buildTaskTree(tasks);
      return flattenTaskTree(tree);
    });
  }

  /**
   * Get subtasks of a task.
   */
  subtasks(parentId: ID) {
    return liveQuery(() => this.taskRepo.getSubtasks(parentId));
  }

  /**
   * Get tasks by tags.
   */
  byTags(tags: string[]) {
    return liveQuery(() => this.taskRepo.getByTags(tags));
  }

  /**
   * Get all tasks grouped by project.
   */
  groupedByProject() {
    return liveQuery(async () => {
      const tasks = await this.taskRepo.getByStatus('open');
      const groups = new Map<string, Task[]>();

      // Group by projectId (null for inbox)
      for (const task of tasks) {
        const key = task.projectId ?? '__inbox__';
        if (!groups.has(key)) {
          groups.set(key, []);
        }
        groups.get(key)!.push(task);
      }

      return groups;
    });
  }

  /**
   * Get task statistics.
   */
  stats() {
    return liveQuery(async () => {
      const [openTasks, completedTasks, overdueTasks] = await Promise.all([
        this.taskRepo.getByStatus('open'),
        this.taskRepo.getRecentlyCompleted(1000),
        this.taskRepo.getOpenDueBy(getTodayKey()),
      ]);

      const today = getTodayKey();
      const overdueCount = overdueTasks.filter(t => isTaskOverdue(t, today)).length;

      return {
        open: openTasks.length,
        completed: completedTasks.length,
        overdue: overdueCount,
        completionRate: calculateCompletionRate([...openTasks, ...completedTasks]),
      };
    });
  }

  /**
   * Get weekly agenda.
   */
  weekAgenda(weekStart: 0 | 6 = 0, tz = 'UTC') {
    return liveQuery(async () => {
      const today = getTodayKey(tz);
      const { start, end } = getWeekBounds(today, weekStart);
      const tasks = await this.taskRepo.getOpenInDateRange(start, end);

      // Group by date
      const days = new Map<DateKey, Task[]>();
      let current = start;
      while (current <= end) {
        days.set(current, []);
        current = addDays(current, 1);
      }

      for (const task of tasks) {
        if (task.dueDate && days.has(task.dueDate)) {
          days.get(task.dueDate)!.push(task);
        }
      }

      return Array.from(days.entries()).map(([date, tasks]) => ({
        date,
        tasks: tasks.sort((a, b) => {
          if (a.priority !== b.priority) return b.priority - a.priority;
          return a.sortOrder - b.sortOrder;
        }),
      }));
    });
  }

  /**
   * Search tasks.
   */
  search(query: string) {
    return liveQuery(() => this.taskRepo.search(query));
  }

  /**
   * Get a single task by ID.
   */
  byId(id: ID) {
    return liveQuery(() => this.taskRepo.get(id));
  }

  /**
   * Get recurring tasks.
   */
  recurring() {
    return liveQuery(() => this.taskRepo.getRecurring());
  }

  /**
   * Get tasks planned for a specific date.
   */
  plannedForDate(date: DateKey) {
    return liveQuery(() => this.taskRepo.getPlannedForDate(date));
  }

  /**
   * Get all parent tasks (non-subtasks) for quick navigation.
   */
  parentTasks() {
    return liveQuery(() => this.taskRepo.getParentTasks());
  }

  /**
   * Custom filter query.
   */
  custom(filter: {
    projectId?: ID | null;
    status?: 'open' | 'done';
    priority?: 0 | 1 | 2 | 3;
    tags?: string[];
    dateRange?: { start: DateKey; end: DateKey };
  }) {
    return liveQuery(async () => {
      let tasks = await this.taskRepo.getAll();

      if (filter.projectId !== undefined) {
        if (filter.projectId === null) {
          tasks = tasks.filter(t => !t.projectId && !t.parentId);
        } else {
          tasks = tasks.filter(t => t.projectId === filter.projectId);
        }
      }

      if (filter.status) {
        tasks = tasks.filter(t => t.status === filter.status);
      }

      if (filter.priority !== undefined) {
        tasks = tasks.filter(t => t.priority === filter.priority);
      }

      if (filter.tags && filter.tags.length > 0) {
        tasks = tasks.filter(t =>
          filter.tags!.every(tag => t.tags.includes(tag))
        );
      }

      if (filter.dateRange) {
        const { start, end } = filter.dateRange;
        tasks = tasks.filter(t => {
          if (!t.dueDate) return false;
          return t.dueDate >= start && t.dueDate <= end;
        });
      }

      return tasks.sort((a, b) => a.sortOrder - b.sortOrder);
    });
  }

  // ===== Plain-Promise snapshot reads =====
  //
  // The liveQuery methods above power reactive UI. Non-reactive consumers
  // (dashboard aggregation, tests, export jobs) need awaitable equivalents —
  // these mirror the SAME repository calls and rule filters, with identical
  // semantics. Kept separate on purpose: zero risk to reactive behavior.

  /** Tasks due or planned for today (mirrors `today()`). */
  async snapshotToday(tz = 'UTC'): Promise<Task[]> {
    const today = getTodayKey(tz);
    const [dueTasks, plannedTasks] = await Promise.all([
      this.taskRepo.getOpenDueBy(today),
      this.taskRepo.getPlannedForDate(today),
    ]);
    const taskMap = new Map<ID, Task>();
    for (const task of dueTasks) {
      if (task.dueDate === today) taskMap.set(task.id, task);
    }
    for (const task of plannedTasks) taskMap.set(task.id, task);
    return Array.from(taskMap.values()).sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority;
      if (a.dueTime && b.dueTime) return a.dueTime.localeCompare(b.dueTime);
      if (a.dueTime) return -1;
      if (b.dueTime) return 1;
      return a.sortOrder - b.sortOrder;
    });
  }

  /** Overdue open tasks (mirrors `overdue()`). */
  async snapshotOverdue(tz = 'UTC'): Promise<Task[]> {
    const today = getTodayKey(tz);
    const tasks = await this.taskRepo.getByStatus('open');
    return tasks
      .filter((t) => isTaskOverdue(t, today))
      .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
  }

  /** Upcoming open tasks within N days (mirrors `upcoming()`). */
  async snapshotUpcoming(tz = 'UTC', days = 7): Promise<Task[]> {
    const today = getTodayKey(tz);
    const endDate = addDays(today, days);
    const tasks = await this.taskRepo.getOpenInDateRange(today, endDate);
    return tasks
      .filter((t) => isTaskUpcoming(t, today, days))
      .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));
  }

  /** Title/note/tag search, newest first, capped (backs global search UI). */
  async snapshotSearch(query: string, limit = 8): Promise<Task[]> {
    const projects=await this.db.table<{id:string;name:string;deletedAt?:number}>('projects').toArray()
    const tasks = await this.taskRepo.search(query,new Set(projects.filter(p=>!p.deletedAt&&p.name.toLowerCase().includes(query.toLowerCase())).map(p=>p.id)));
    return tasks
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }
}
