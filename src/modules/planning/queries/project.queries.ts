import { liveQuery } from 'dexie';
import type { DayflowDB } from '../../../core/db/database';
import { ProjectRepository } from '../repositories/project.repository';
import { TaskRepository } from '../repositories/task.repository';
import { calculateCompletionRate } from '../domain/rules';
import type { ID } from '../../../core/domain/types';

/**
 * Project queries with aggregated stats.
 */
export class ProjectQueries {
  private projectRepo: ProjectRepository;
  private taskRepo: TaskRepository;

  constructor(private readonly db: DayflowDB) {
    this.projectRepo = new ProjectRepository(db.table('projects'));
    this.taskRepo = new TaskRepository(db.table('tasks'));
  }

  /**
   * Get all active projects.
   */
  active() {
    return liveQuery(() => this.projectRepo.getActive());
  }

  /**
   * Get all archived projects.
   */
  archived() {
    return liveQuery(() => this.projectRepo.getArchived());
  }

  /**
   * Get a single project by ID.
   */
  byId(id: ID) {
    return liveQuery(() => this.projectRepo.get(id));
  }

  /**
   * Get project with task statistics.
   */
  withStats(id: ID) {
    return liveQuery(async () => {
      const [project, tasks] = await Promise.all([
        this.projectRepo.get(id),
        this.taskRepo.getByProject(id),
      ]);

      if (!project) return null;

      const openTasks = tasks.filter(t => t.status === 'open');
      const stats = calculateCompletionRate(tasks);

      return {
        project,
        taskCount: tasks.length,
        openCount: openTasks.length,
        completedCount: stats.completed,
        completionPercentage: stats.percentage,
      };
    });
  }

  /**
   * Get all active projects with task counts.
   */
  activeWithCounts() {
    return liveQuery(async () => {
      const projects = await this.projectRepo.getActive();

      const projectsWithCounts = await Promise.all(
        projects.map(async project => {
          const tasks = await this.taskRepo.getByProject(project.id);
          const openCount = tasks.filter(t => t.status === 'open').length;
          const stats = calculateCompletionRate(tasks);

          return {
            project,
            taskCount: tasks.length,
            openCount,
            completedCount: stats.completed,
            completionPercentage: stats.percentage,
          };
        })
      );

      return projectsWithCounts;
    });
  }

  /**
   * Search projects.
   */
  search(query: string) {
    return liveQuery(() => this.projectRepo.search(query));
  }
}
