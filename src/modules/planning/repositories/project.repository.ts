import type { Table } from 'dexie';
import type { Project } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { ID } from '../../../core/domain/types';

/**
 * Project repository with planning-specific queries.
 */
export class ProjectRepository extends Repository<Project> {
  constructor(table: Table<Project, ID>) {
    super(table);
  }

  /**
   * Get all active (non-archived) projects.
   */
  async getActive(): Promise<Project[]> {
    return this.table
      .filter(p => isLive(p) && !p.archivedAt)
      .sortBy('sortOrder');
  }

  /**
   * Get all archived projects.
   */
  async getArchived(): Promise<Project[]> {
    return this.table
      .filter(p => isLive(p) && p.archivedAt !== null)
      .reverse()
      .sortBy('archivedAt');
  }

  /**
   * Check if a project is archived.
   */
  async isArchived(id: ID): Promise<boolean> {
    const project = await this.get(id);
    return project ? project.archivedAt !== null : false;
  }

  /**
   * Search projects by name.
   */
  async search(query: string): Promise<Project[]> {
    const lowerQuery = query.toLowerCase();
    return this.table
      .filter(p => isLive(p) && p.name.toLowerCase().includes(lowerQuery))
      .toArray();
  }
}
