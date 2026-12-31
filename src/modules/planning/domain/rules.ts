import type { Task, Project } from './schemas';
import type { DateKey } from '../../../core/domain/types';
import { DomainError } from '../../../core/domain/errors';

/**
 * Pure business rules for the planning domain.
 * No dependencies on Dexie, React, or any framework.
 */

export class TaskValidationError extends DomainError {
  constructor(message: string, public readonly field?: string) {
    super('TASK_VALIDATION_ERROR', message);
  }
}

export class ProjectHasTasksError extends DomainError {
  constructor(public readonly projectId: string, public readonly taskCount: number) {
    super(
      'PROJECT_HAS_TASKS',
      `Cannot delete project with ${taskCount} non-deleted tasks. Archive it instead.`
    );
  }
}

export class CircularDependencyError extends DomainError {
  constructor(public readonly taskId: string, public readonly parentId: string) {
    super(
      'CIRCULAR_DEPENDENCY',
      `Task ${taskId} cannot be a subtask of ${parentId} as it would create a circular dependency.`
    );
  }
}

/**
 * Validate task business rules before persistence.
 */
export function validateTask(task: Partial<Task>, existing?: Task): void {
  // Cannot have both projectId and parentId
  if (task.projectId && task.parentId) {
    throw new TaskValidationError(
      'A task cannot belong to both a project and be a subtask',
      'parentId'
    );
  }

  // Completed tasks must have completedAt
  if (task.status === 'done' && !task.completedAt && !existing?.completedAt) {
    throw new TaskValidationError(
      'Completed tasks must have a completion timestamp',
      'completedAt'
    );
  }

  // Open tasks should not have completedAt
  if (task.status === 'open' && task.completedAt) {
    throw new TaskValidationError(
      'Open tasks cannot have a completion timestamp',
      'completedAt'
    );
  }

  // Recurring tasks cannot be subtasks
  if (task.recurrence && task.parentId) {
    throw new TaskValidationError(
      'Recurring tasks cannot be subtasks',
      'recurrence'
    );
  }

  // Validate priority range
  if (task.priority !== undefined && ![0, 1, 2, 3].includes(task.priority)) {
    throw new TaskValidationError('Priority must be 0, 1, 2, or 3', 'priority');
  }

  // Due time requires due date
  if (task.dueTime && !task.dueDate) {
    throw new TaskValidationError('Due time requires a due date', 'dueTime');
  }
}

/**
 * Check if a task is overdue.
 */
export function isTaskOverdue(task: Task, today: DateKey): boolean {
  if (task.status === 'done' || !task.dueDate) return false;
  return task.dueDate < today;
}

/**
 * Check if a task is due today.
 */
export function isTaskDueToday(task: Task, today: DateKey): boolean {
  if (task.status === 'done' || !task.dueDate) return false;
  return task.dueDate === today;
}

/**
 * Check if a task is due in the upcoming period (next 7 days).
 */
export function isTaskUpcoming(task: Task, today: DateKey, days = 7): boolean {
  if (task.status === 'done' || !task.dueDate) return false;
  if (task.dueDate <= today) return false;
  
  const dueDate = new Date(task.dueDate);
  const todayDate = new Date(today);
  const diffTime = dueDate.getTime() - todayDate.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  
  return diffDays > 0 && diffDays <= days;
}

/**
 * Check if a task is planned for today.
 */
export function isTaskPlannedToday(task: Task, today: DateKey): boolean {
  return task.planDate === today && task.status === 'open';
}

/**
 * Calculate task completion progress for a project or list.
 */
export function calculateCompletionRate(tasks: Task[]): {
  total: number;
  completed: number;
  percentage: number;
} {
  const total = tasks.length;
  const completed = tasks.filter(t => t.status === 'done').length;
  const percentage = total > 0 ? Math.round((completed / total) * 100) : 0;
  
  return { total, completed, percentage };
}

/**
 * Detect circular dependencies in task parent-child relationships.
 * Returns true if making childId a subtask of parentId would create a cycle.
 */
export function wouldCreateCircularDependency(
  childId: string,
  parentId: string,
  allTasks: Task[]
): boolean {
  const taskMap = new Map(allTasks.map(t => [t.id, t]));
  
  // Walk up the parent chain from the proposed parent
  let currentId: string | null = parentId;
  const visited = new Set<string>();
  
  while (currentId) {
    if (currentId === childId) return true; // Found a cycle
    if (visited.has(currentId)) return true; // Infinite loop guard
    
    visited.add(currentId);
    const task = taskMap.get(currentId);
    currentId = task?.parentId ?? null;
  }
  
  return false;
}

/**
 * Build a hierarchical tree of tasks with their subtasks.
 */
export function buildTaskTree(tasks: Task[]): TaskNode[] {
  const taskMap = new Map(tasks.map(t => [t.id, t]));
  const roots: TaskNode[] = [];
  const nodes = new Map<string, TaskNode>();

  // Create nodes
  for (const task of tasks) {
    nodes.set(task.id, {
      task,
      children: [],
    });
  }

  // Build tree
  for (const task of tasks) {
    const node = nodes.get(task.id)!;
    
    if (task.parentId) {
      const parent = nodes.get(task.parentId);
      if (parent) {
        parent.children.push(node);
      } else {
        // Parent not in filtered list or deleted - treat as root
        roots.push(node);
      }
    } else {
      roots.push(node);
    }
  }

  // Sort by sortOrder at each level
  const sortNodes = (nodeList: TaskNode[]) => {
    nodeList.sort((a, b) => a.task.sortOrder - b.task.sortOrder);
    nodeList.forEach(n => sortNodes(n.children));
  };
  sortNodes(roots);

  return roots;
}

export interface TaskNode {
  task: Task;
  children: TaskNode[];
}

/**
 * Flatten a task tree into a depth-first list with level indicators.
 */
export function flattenTaskTree(tree: TaskNode[]): FlatTask[] {
  const result: FlatTask[] = [];
  
  const traverse = (node: TaskNode, level: number) => {
    result.push({
      task: node.task,
      level,
      hasChildren: node.children.length > 0,
    });
    for (const child of node.children) {
      traverse(child, level + 1);
    }
  };
  
  for (const root of tree) {
    traverse(root, 0);
  }
  
  return result;
}

export interface FlatTask {
  task: Task;
  level: number;
  hasChildren: boolean;
}

/**
 * Calculate the next sort order for a new task in a container.
 */
export function getNextSortOrder(existingTasks: Task[]): number {
  if (existingTasks.length === 0) return 0;
  const maxOrder = Math.max(...existingTasks.map(t => t.sortOrder));
  return maxOrder + 1;
}

/**
 * Reorder tasks after drag and drop.
 * Returns a map of task ID → new sortOrder for tasks that need updating.
 */
export function reorderTasks(
  tasks: Task[],
  movedTaskId: string,
  newIndex: number
): Map<string, number> {
  const sortedTasks = [...tasks].sort((a, b) => a.sortOrder - b.sortOrder);
  const movedTaskIndex = sortedTasks.findIndex(t => t.id === movedTaskId);
  
  if (movedTaskIndex === -1) return new Map();
  
  // Remove from old position
  const [movedTask] = sortedTasks.splice(movedTaskIndex, 1);
  
  // Insert at new position
  sortedTasks.splice(newIndex, 0, movedTask!);
  
  // Reassign sortOrder
  const updates = new Map<string, number>();
  sortedTasks.forEach((task, index) => {
    if (task.sortOrder !== index) {
      updates.set(task.id, index);
    }
  });
  
  return updates;
}

/**
 * Check if two date ranges overlap.
 */
export function dateRangesOverlap(
  start1: DateKey,
  end1: DateKey,
  start2: DateKey,
  end2: DateKey
): boolean {
  return start1 <= end2 && end1 >= start2;
}

/**
 * Get a date key for today in the user's timezone.
 */
export function getTodayKey(tz: string = 'UTC'): DateKey {
  const now = new Date();
  // Simple implementation - in production would use proper timezone handling
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Add days to a date key.
 */
export function addDays(dateKey: DateKey, days: number): DateKey {
  const date = new Date(dateKey+'T12:00:00Z');
  date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
}

/**
 * Get start and end of week for a given date.
 */
export function getWeekBounds(dateKey: DateKey, weekStart: 0 | 6 = 0): {
  start: DateKey;
  end: DateKey;
} {
  const date = new Date(dateKey);
  const day = date.getDay();
  const diff = (day - weekStart + 7) % 7;
  
  const start = new Date(date);
  start.setDate(start.getDate() - diff);
  
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  
  return {
    start: toDateKey(start),
    end: toDateKey(end),
  };
}

/**
 * Get start and end of month for a given date.
 */
export function getMonthBounds(dateKey: DateKey): {
  start: DateKey;
  end: DateKey;
} {
  const date = new Date(dateKey);
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  
  return {
    start: toDateKey(start),
    end: toDateKey(end),
  };
}

function toDateKey(date: Date): DateKey {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
