import Dexie, { type Table } from 'dexie';
import type { Task } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { DateKey, ID } from '../../../core/domain/types';

/**
 * Task repository with planning-specific queries.
 */
export class TaskRepository extends Repository<Task> {
  constructor(table: Table<Task, ID>) {
    super(table);
  }

  // Use IndexedDB getAll in one read instead of a cursor callback per task.
  override async getAll(): Promise<Task[]> {
    return (await this.table.toArray()).filter(isLive);
  }

  /**
   * Get tasks by status.
   */
  async getByStatus(status: 'open' | 'done'): Promise<Task[]> {
    return this.table
      .where('[status+dueDate]')
      .between([status, Dexie.minKey], [status, Dexie.maxKey])
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();
  }

  /**
   * Get open tasks due on or before a date.
   */
  async getOpenDueBy(date: DateKey): Promise<Task[]> {
    return this.table
      .where('[status+dueDate]')
      .between(['open', Dexie.minKey], ['open', date], true, true)
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();
  }

  /**
   * Get tasks planned for a specific date.
   */
  async getPlannedForDate(date: DateKey): Promise<Task[]> {
    return this.table
      .where('[status+planDate]')
      .equals(['open', date])
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();
  }

  /**
   * Get open tasks with due dates in a date range.
   */
  async getOpenInDateRange(start: DateKey, end: DateKey): Promise<Task[]> {
    return this.table
      .where('[status+dueDate]')
      .between(['open', start], ['open', end], true, true)
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();
  }

  /**
   * Get all tasks in a project.
   */
  async getByProject(projectId: ID): Promise<Task[]> {
    return this.table
      .where('[projectId+status]')
      .between([projectId, Dexie.minKey], [projectId, Dexie.maxKey])
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();
  }

  /**
   * Get open tasks in a project.
   */
  async getOpenInProject(projectId: ID): Promise<Task[]> {
    return this.table
      .where('[projectId+status]')
      .equals([projectId, 'open'])
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();
  }

  /**
   * Get subtasks of a parent task.
   */
  async getSubtasks(parentId: ID): Promise<Task[]> {
    return this.table.filter((t) => isLive(t) && t.parentId === parentId).toArray();
  }

  /**
   * Get tasks by tags (intersection).
   */
  async getByTags(tags: string[]): Promise<Task[]> {
    if (tags.length === 0) return [];

    // Get tasks with first tag
    const tasks = await this.table
      .where('tags')
      .equals(tags[0]!)
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();

    // Filter by remaining tags
    if (tags.length === 1) return tasks;

    return tasks.filter((t) => tags.every((tag) => t.tags.includes(tag)));
  }

  /**
   * Get open tasks without a project or parent (inbox items).
   */
  async getInbox(): Promise<Task[]> {
    return this.table
      .where('status')
      .equals('open')
      .filter((t) => isLive(t) && !t.archived && !t.projectId && !t.parentId)
      .toArray();
  }

  /**
   * Get recently completed tasks.
   */
  async getRecentlyCompleted(limit = 50): Promise<Task[]> {
    const tasks = await this.table
      .where('status')
      .equals('done')
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .toArray();

    return tasks.sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0)).slice(0, limit);
  }

  /**
   * Search tasks by title.
   */
  async search(query: string, projects = new Set<string>()): Promise<Task[]> {
    const lowerQuery = query.toLowerCase();
    return this.table
      .filter(
        (t) =>
          isLive(t) &&
          !t.archived &&
          !t.skipped &&
          (projects.has(t.projectId ?? '') ||
            [t.title, t.notes, ...t.tags].join(' ').toLowerCase().includes(lowerQuery)),
      )
      .toArray();
  }

  /**
   * Get tasks with recurrence rules.
   */
  async getRecurring(): Promise<Task[]> {
    return this.table.filter((t) => isLive(t) && t.recurrence !== undefined).toArray();
  }

  /**
   * Count open tasks in a project.
   */
  async countOpenInProject(projectId: ID): Promise<number> {
    return this.table
      .where('[projectId+status]')
      .equals([projectId, 'open'])
      .filter((t) => isLive(t) && !t.archived && !t.skipped)
      .count();
  }

  /**
   * Get all parent tasks (non-subtasks).
   */
  async getParentTasks(): Promise<Task[]> {
    return this.table.filter((t) => isLive(t) && !t.parentId).toArray();
  }
}
