import { describe, it, expect, beforeEach } from 'vitest';
import { DayflowDB } from '../../../core/db/database';
import { PlanningService } from './planning.service';
import { TaskValidationError, CircularDependencyError, ProjectHasTasksError } from '../domain/rules';
import 'fake-indexeddb/auto';

describe('PlanningService', () => {
  let db: DayflowDB;
  let service: PlanningService;

  beforeEach(async () => {
    // Use unique DB name for each test to avoid conflicts
    db = new DayflowDB(`test-${Math.random()}`);
    await db.open();
    service = new PlanningService(db);
  });

  it.each(['gregorian','jalali'] as const)('persists one successor per completion and respects %s limits', async calendar => {
    const task=await service.createTask({title:'Practice',dueDate:'2026-03-20',
      recurrence:{calendar,interval:1,freq:'daily',count:2},checklist:[{label:'Read',done:true}]})
    await Promise.all([service.completeTask(task.id),service.completeTask(task.id)])
    const restored=new PlanningService(db)
    await restored.uncompleteTask(task.id)
    await restored.completeTask(task.id)
    const {tasks}=await restored.workspace()
    const remaining=tasks.filter(t=>t.status==='open')
    expect(remaining).toHaveLength(1)
    expect(remaining[0]).toMatchObject({dueDate:'2026-03-21',checklist:[{label:'Read',done:false}]})
    await restored.completeTask(remaining[0]!.id)
    expect((await restored.workspace()).tasks).toHaveLength(2)
  })

  describe('Project Operations', () => {
    it('creates a project', async () => {
      const project = await service.createProject({
        name: 'Test Project',
        color: '#ff0000',
        icon: '📝',
      });

      expect(project.name).toBe('Test Project');
      expect(project.color).toBe('#ff0000');
      expect(project.icon).toBe('📝');
      expect(project.archivedAt).toBeNull();
      expect(project.sortOrder).toBe(0);
    });

    it('updates a project', async () => {
      const project = await service.createProject({
        name: 'Original Name',
      });

      const updated = await service.updateProject(project.id, {
        name: 'Updated Name',
        color: '#00ff00',
      });

      expect(updated.name).toBe('Updated Name');
      expect(updated.color).toBe('#00ff00');
      expect(updated.rev).toBe(2);
    });

    it('archives a project', async () => {
      const project = await service.createProject({
        name: 'Test Project',
      });

      await service.archiveProject(project.id);

      const archived = await db.table('projects').get(project.id);
      expect(archived?.archivedAt).not.toBeNull();
    });

    it('unarchives a project', async () => {
      const project = await service.createProject({
        name: 'Test Project',
      });

      await service.archiveProject(project.id);
      await service.unarchiveProject(project.id);

      const unarchived = await db.table('projects').get(project.id);
      expect(unarchived?.archivedAt).toBeNull();
    });

    it('prevents deleting project with tasks', async () => {
      const project = await service.createProject({
        name: 'Test Project',
      });

      await service.createTask({
        title: 'Test Task',
        projectId: project.id,
      });

      await expect(service.deleteProject(project.id)).rejects.toThrow(
        ProjectHasTasksError
      );
    });

    it('reorders projects', async () => {
      const p1 = await service.createProject({ name: 'Project 1' });
      const p2 = await service.createProject({ name: 'Project 2' });
      const p3 = await service.createProject({ name: 'Project 3' });

      // Move p3 to position 0
      await service.reorderProjects(p3.id, 0);

      const projects = await db.table('projects')
        .toArray()
        .then(arr => arr.filter(p => !p.deletedAt).sort((a, b) => a.sortOrder - b.sortOrder));

      expect(projects[0]!.id).toBe(p3.id);
      expect(projects[1]!.id).toBe(p1.id);
      expect(projects[2]!.id).toBe(p2.id);
    });
  });

  describe('Task Operations', () => {
    it('creates a task', async () => {
      const task = await service.createTask({
        title: 'Test Task',
        priority: 2,
        dueDate: '2024-01-15',
        tags: ['important'],
      });

      expect(task.title).toBe('Test Task');
      expect(task.priority).toBe(2);
      expect(task.dueDate).toBe('2024-01-15');
      expect(task.tags).toEqual(['important']);
      expect(task.status).toBe('open');
      expect(task.completedAt).toBeNull();
    });

    it('creates a task in a project', async () => {
      const project = await service.createProject({ name: 'Project' });
      const task = await service.createTask({
        title: 'Task in Project',
        projectId: project.id,
      });

      expect(task.projectId).toBe(project.id);
      expect(task.parentId).toBeNull();
    });

    it('creates a subtask', async () => {
      const parent = await service.createTask({ title: 'Parent Task' });
      const subtask = await service.createTask({
        title: 'Subtask',
        parentId: parent.id,
      });

      expect(subtask.parentId).toBe(parent.id);
      expect(subtask.projectId).toBeNull();
    });

    it('prevents task with both projectId and parentId', async () => {
      const project = await service.createProject({ name: 'Project' });
      const parent = await service.createTask({ title: 'Parent' });

      await expect(
        service.createTask({
          title: 'Invalid',
          projectId: project.id,
          parentId: parent.id,
        })
      ).rejects.toThrow(TaskValidationError);
    });

    it('prevents circular dependency', async () => {
      const task1 = await service.createTask({ title: 'Task 1' });
      const task2 = await service.createTask({
        title: 'Task 2',
        parentId: task1.id,
      });

      await expect(
        service.updateTask(task1.id, { parentId: task2.id })
      ).rejects.toThrow(CircularDependencyError);
    });

    it('updates a task', async () => {
      const task = await service.createTask({ title: 'Original' });
      const updated = await service.updateTask(task.id, {
        title: 'Updated',
        priority: 3,
        dueDate: '2024-02-01',
      });

      expect(updated.title).toBe('Updated');
      expect(updated.priority).toBe(3);
      expect(updated.dueDate).toBe('2024-02-01');
      expect(updated.rev).toBe(2);
    });

    it('completes a task', async () => {
      const task = await service.createTask({ title: 'Task' });
      const completed = await service.completeTask(task.id);

      expect(completed.status).toBe('done');
      expect(completed.completedAt).not.toBeNull();
      expect(completed.rev).toBe(2);
    });

    it('uncompletes a task', async () => {
      const task = await service.createTask({ title: 'Task' });
      await service.completeTask(task.id);
      const uncompleted = await service.uncompleteTask(task.id);

      expect(uncompleted.status).toBe('open');
      expect(uncompleted.completedAt).toBeNull();
    });

    it('creates next occurrence on completing recurring task', async () => {
      const task = await service.createTask({
        title: 'Recurring Task',
        dueDate: '2024-01-15',
        recurrence: {
          freq: 'weekly',
          interval: 1,
          calendar: 'gregorian',
        },
      });

      await service.completeTask(task.id);

      const tasks = await db.table('tasks')
        .filter(t => !t.deletedAt && t.status === 'open')
        .toArray();

      expect(tasks.length).toBe(1);
      expect(tasks[0]!.title).toBe('Recurring Task');
      expect(tasks[0]!.dueDate).toBe('2024-01-22');
    });

    it('deletes a task and its subtasks', async () => {
      const parent = await service.createTask({ title: 'Parent' });
      const child1 = await service.createTask({
        title: 'Child 1',
        parentId: parent.id,
      });
      const child2 = await service.createTask({
        title: 'Child 2',
        parentId: parent.id,
      });

      await service.deleteTask(parent.id);

      const tasks = await db.table('tasks').toArray();
      const liveTasks = tasks.filter(t => !t.deletedAt);

      expect(liveTasks.length).toBe(0);
    });

    it('plans task for today', async () => {
      const task = await service.createTask({ title: 'Task' });
      const planned = await service.planTaskForToday(task.id);

      expect(planned.planDate).not.toBeNull();
    });

    it('unplans a task', async () => {
      const task = await service.createTask({ title: 'Task' });
      await service.planTaskForToday(task.id);
      const unplanned = await service.unplanTask(task.id);

      expect(unplanned.planDate).toBeNull();
    });

    it('moves task to project', async () => {
      const project1 = await service.createProject({ name: 'Project 1' });
      const project2 = await service.createProject({ name: 'Project 2' });
      
      const task = await service.createTask({
        title: 'Task',
        projectId: project1.id,
      });

      const moved = await service.moveTaskToProject(task.id, project2.id);

      expect(moved.projectId).toBe(project2.id);
    });

    it('moves task to inbox', async () => {
      const project = await service.createProject({ name: 'Project' });
      const task = await service.createTask({
        title: 'Task',
        projectId: project.id,
      });

      const moved = await service.moveTaskToProject(task.id, null);

      expect(moved.projectId).toBeNull();
    });

    it('duplicates a task', async () => {
      const task = await service.createTask({
        title: 'Original Task',
        priority: 2,
        tags: ['important'],
      });

      const duplicate = await service.duplicateTask(task.id);

      expect(duplicate.id).not.toBe(task.id);
      expect(duplicate.title).toBe('Original Task (copy)');
      expect(duplicate.priority).toBe(2);
      expect(duplicate.tags).toEqual(['important']);
      expect(duplicate.status).toBe('open');
    });

    it('bulk completes tasks', async () => {
      const task1 = await service.createTask({ title: 'Task 1' });
      const task2 = await service.createTask({ title: 'Task 2' });
      const task3 = await service.createTask({ title: 'Task 3' });

      await service.bulkCompleteTasks([task1.id, task2.id]);

      const tasks = await db.table('tasks').toArray();
      const completed = tasks.filter(t => t.status === 'done');

      expect(completed.length).toBe(2);
    });

    it('bulk deletes tasks', async () => {
      const task1 = await service.createTask({ title: 'Task 1' });
      const task2 = await service.createTask({ title: 'Task 2' });
      const task3 = await service.createTask({ title: 'Task 3' });

      await service.bulkDeleteTasks([task1.id, task2.id]);

      const tasks = await db.table('tasks').toArray();
      const live = tasks.filter(t => !t.deletedAt);

      expect(live.length).toBe(1);
      expect(live[0]!.id).toBe(task3.id);
    });
  });

  describe('Task Ordering', () => {
    it('assigns correct sort order for new tasks', async () => {
      const task1 = await service.createTask({ title: 'Task 1' });
      const task2 = await service.createTask({ title: 'Task 2' });
      const task3 = await service.createTask({ title: 'Task 3' });

      expect(task1.sortOrder).toBe(0);
      expect(task2.sortOrder).toBe(1);
      expect(task3.sortOrder).toBe(2);
    });

    it('reorders tasks', async () => {
      const task1 = await service.createTask({ title: 'Task 1' });
      const task2 = await service.createTask({ title: 'Task 2' });
      const task3 = await service.createTask({ title: 'Task 3' });

      // Move task3 to position 0
      await service.reorderTasks(task3.id, 0);

      const tasks = await db.table('tasks')
        .filter(t => !t.deletedAt)
        .sortBy('sortOrder');

      expect(tasks[0]!.id).toBe(task3.id);
      expect(tasks[1]!.id).toBe(task1.id);
      expect(tasks[2]!.id).toBe(task2.id);
    });
  });
});
