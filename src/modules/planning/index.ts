/**
 * Planning Module — Public API
 *
 * Exports services, queries, and types for task management, projects,
 * and daily planning features.
 */

export { PlanningService } from './services/planning.service';
export { TaskQueries } from './queries/task.queries';
export { ProjectQueries } from './queries/project.queries';

export { TaskRepository } from './repositories/task.repository';
export { ProjectRepository } from './repositories/project.repository';

export type { Task, Project } from './domain/schemas';
export { taskSchema, projectSchema } from './domain/schemas';

export {
  validateTask,
  isTaskOverdue,
  isTaskDueToday,
  isTaskUpcoming,
  isTaskPlannedToday,
  calculateCompletionRate,
  wouldCreateCircularDependency,
  buildTaskTree,
  flattenTaskTree,
  reorderTasks,
  getNextSortOrder,
  getTodayKey,
  addDays,
  getWeekBounds,
  getMonthBounds,
  dateRangesOverlap,
  TaskValidationError,
  ProjectHasTasksError,
  CircularDependencyError,
} from './domain/rules';

export type { TaskNode, FlatTask } from './domain/rules';
export {nextDates} from './services/planning.service'
