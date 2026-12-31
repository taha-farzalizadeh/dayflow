import { describe, it, expect } from 'vitest';
import {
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
  TaskValidationError,
  CircularDependencyError,
} from './rules';
import type { Task } from './schemas';

function createMockTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    deletedAt: null,
    rev: 1,
    dirty: 1,
    title: 'Test Task',
    projectId: null,
    parentId: null,
    status: 'open',
    priority: 0,
    dueDate: null,
    planDate: null,
    tags: [],
    completedAt: null,
    sortOrder: 0,
    ...overrides,
  };
}

describe('Task Validation', () => {
  it('allows valid task', () => {
    expect(() => {
      validateTask({
        title: 'Valid task',
        status: 'open',
      });
    }).not.toThrow();
  });

  it('prevents task with both projectId and parentId', () => {
    expect(() => {
      validateTask({
        projectId: 'proj-1',
        parentId: 'task-1',
      });
    }).toThrow(TaskValidationError);
  });

  it('requires completedAt for done tasks', () => {
    expect(() => {
      validateTask({
        status: 'done',
      });
    }).toThrow(TaskValidationError);
  });

  it('prevents completedAt for open tasks', () => {
    expect(() => {
      validateTask({
        status: 'open',
        completedAt: Date.now(),
      });
    }).toThrow(TaskValidationError);
  });

  it('prevents recurring subtasks', () => {
    expect(() => {
      validateTask({
        parentId: 'task-1',
        recurrence: {
          freq: 'daily',
          interval: 1,
          calendar: 'gregorian',
        },
      });
    }).toThrow(TaskValidationError);
  });

  it('requires dueDate for dueTime', () => {
    expect(() => {
      validateTask({
        dueTime: '14:30',
      });
    }).toThrow(TaskValidationError);
  });
});

describe('Task Status Checks', () => {
  const today = '2024-01-15';

  describe('isTaskOverdue', () => {
    it('returns true for overdue task', () => {
      const task = createMockTask({ dueDate: '2024-01-10', status: 'open' });
      expect(isTaskOverdue(task, today)).toBe(true);
    });

    it('returns false for completed task', () => {
      const task = createMockTask({
        dueDate: '2024-01-10',
        status: 'done',
        completedAt: Date.now(),
      });
      expect(isTaskOverdue(task, today)).toBe(false);
    });

    it('returns false for task without due date', () => {
      const task = createMockTask({ status: 'open' });
      expect(isTaskOverdue(task, today)).toBe(false);
    });

    it('returns false for task due today', () => {
      const task = createMockTask({ dueDate: today, status: 'open' });
      expect(isTaskOverdue(task, today)).toBe(false);
    });
  });

  describe('isTaskDueToday', () => {
    it('returns true for task due today', () => {
      const task = createMockTask({ dueDate: today, status: 'open' });
      expect(isTaskDueToday(task, today)).toBe(true);
    });

    it('returns false for task due yesterday', () => {
      const task = createMockTask({ dueDate: '2024-01-14', status: 'open' });
      expect(isTaskDueToday(task, today)).toBe(false);
    });

    it('returns false for completed task', () => {
      const task = createMockTask({
        dueDate: today,
        status: 'done',
        completedAt: Date.now(),
      });
      expect(isTaskDueToday(task, today)).toBe(false);
    });
  });

  describe('isTaskUpcoming', () => {
    it('returns true for task due within 7 days', () => {
      const task = createMockTask({ dueDate: '2024-01-20', status: 'open' });
      expect(isTaskUpcoming(task, today)).toBe(true);
    });

    it('returns false for task due today', () => {
      const task = createMockTask({ dueDate: today, status: 'open' });
      expect(isTaskUpcoming(task, today)).toBe(false);
    });

    it('returns false for task due beyond 7 days', () => {
      const task = createMockTask({ dueDate: '2024-01-25', status: 'open' });
      expect(isTaskUpcoming(task, today)).toBe(false);
    });
  });

  describe('isTaskPlannedToday', () => {
    it('returns true for task planned today', () => {
      const task = createMockTask({ planDate: today, status: 'open' });
      expect(isTaskPlannedToday(task, today)).toBe(true);
    });

    it('returns false for completed task', () => {
      const task = createMockTask({
        planDate: today,
        status: 'done',
        completedAt: Date.now(),
      });
      expect(isTaskPlannedToday(task, today)).toBe(false);
    });
  });
});

describe('Completion Rate', () => {
  it('calculates completion rate correctly', () => {
    const tasks = [
      createMockTask({ id: '1', status: 'done', completedAt: Date.now() }),
      createMockTask({ id: '2', status: 'done', completedAt: Date.now() }),
      createMockTask({ id: '3', status: 'open' }),
      createMockTask({ id: '4', status: 'open' }),
    ];

    const rate = calculateCompletionRate(tasks);

    expect(rate).toEqual({
      total: 4,
      completed: 2,
      percentage: 50,
    });
  });

  it('returns 0% for all open tasks', () => {
    const tasks = [
      createMockTask({ id: '1', status: 'open' }),
      createMockTask({ id: '2', status: 'open' }),
    ];

    const rate = calculateCompletionRate(tasks);

    expect(rate.percentage).toBe(0);
  });

  it('returns 100% for all completed tasks', () => {
    const tasks = [
      createMockTask({ id: '1', status: 'done', completedAt: Date.now() }),
      createMockTask({ id: '2', status: 'done', completedAt: Date.now() }),
    ];

    const rate = calculateCompletionRate(tasks);

    expect(rate.percentage).toBe(100);
  });

  it('returns 0% for empty list', () => {
    const rate = calculateCompletionRate([]);

    expect(rate).toEqual({
      total: 0,
      completed: 0,
      percentage: 0,
    });
  });
});

describe('Circular Dependency Detection', () => {
  it('detects direct circular dependency', () => {
    const tasks = [
      createMockTask({ id: 'task-1', parentId: 'task-2' }),
      createMockTask({ id: 'task-2', parentId: null }),
    ];

    const result = wouldCreateCircularDependency('task-2', 'task-1', tasks);

    expect(result).toBe(true);
  });

  it('detects indirect circular dependency', () => {
    const tasks = [
      createMockTask({ id: 'task-1', parentId: 'task-2' }),
      createMockTask({ id: 'task-2', parentId: 'task-3' }),
      createMockTask({ id: 'task-3', parentId: null }),
    ];

    const result = wouldCreateCircularDependency('task-3', 'task-1', tasks);

    expect(result).toBe(true);
  });

  it('allows valid parent-child relationship', () => {
    const tasks = [
      createMockTask({ id: 'task-1', parentId: null }),
      createMockTask({ id: 'task-2', parentId: null }),
    ];

    const result = wouldCreateCircularDependency('task-2', 'task-1', tasks);

    expect(result).toBe(false);
  });
});

describe('Task Tree Building', () => {
  it('builds flat list as tree', () => {
    const tasks = [
      createMockTask({ id: 'task-1', sortOrder: 0 }),
      createMockTask({ id: 'task-2', sortOrder: 1 }),
    ];

    const tree = buildTaskTree(tasks);

    expect(tree).toHaveLength(2);
    expect(tree[0]!.task.id).toBe('task-1');
    expect(tree[1]!.task.id).toBe('task-2');
    expect(tree[0]!.children).toHaveLength(0);
  });

  it('builds hierarchical tree', () => {
    const tasks = [
      createMockTask({ id: 'parent', sortOrder: 0 }),
      createMockTask({ id: 'child-1', parentId: 'parent', sortOrder: 0 }),
      createMockTask({ id: 'child-2', parentId: 'parent', sortOrder: 1 }),
    ];

    const tree = buildTaskTree(tasks);

    expect(tree).toHaveLength(1);
    expect(tree[0]!.task.id).toBe('parent');
    expect(tree[0]!.children).toHaveLength(2);
    expect(tree[0]!.children[0]!.task.id).toBe('child-1');
    expect(tree[0]!.children[1]!.task.id).toBe('child-2');
  });

  it('handles orphaned tasks', () => {
    const tasks = [
      createMockTask({ id: 'task-1', parentId: 'nonexistent', sortOrder: 0 }),
    ];

    const tree = buildTaskTree(tasks);

    // Orphaned task becomes root
    expect(tree).toHaveLength(1);
    expect(tree[0]!.task.id).toBe('task-1');
  });
});

describe('Task Tree Flattening', () => {
  it('flattens tree with level indicators', () => {
    const tree = [
      {
        task: createMockTask({ id: 'parent' }),
        children: [
          {
            task: createMockTask({ id: 'child-1' }),
            children: [],
          },
          {
            task: createMockTask({ id: 'child-2' }),
            children: [
              {
                task: createMockTask({ id: 'grandchild' }),
                children: [],
              },
            ],
          },
        ],
      },
    ];

    const flat = flattenTaskTree(tree);

    expect(flat).toHaveLength(4);
    expect(flat[0]!.task.id).toBe('parent');
    expect(flat[0]!.level).toBe(0);
    expect(flat[0]!.hasChildren).toBe(true);

    expect(flat[1]!.task.id).toBe('child-1');
    expect(flat[1]!.level).toBe(1);
    expect(flat[1]!.hasChildren).toBe(false);

    expect(flat[2]!.task.id).toBe('child-2');
    expect(flat[2]!.level).toBe(1);
    expect(flat[2]!.hasChildren).toBe(true);

    expect(flat[3]!.task.id).toBe('grandchild');
    expect(flat[3]!.level).toBe(2);
    expect(flat[3]!.hasChildren).toBe(false);
  });
});

describe('Sort Order Management', () => {
  it('gets next sort order', () => {
    const tasks = [
      createMockTask({ sortOrder: 0 }),
      createMockTask({ sortOrder: 1 }),
      createMockTask({ sortOrder: 2 }),
    ];

    const next = getNextSortOrder(tasks);

    expect(next).toBe(3);
  });

  it('returns 0 for empty list', () => {
    const next = getNextSortOrder([]);

    expect(next).toBe(0);
  });

  it('reorders tasks correctly', () => {
    const tasks = [
      createMockTask({ id: 'task-1', sortOrder: 0 }),
      createMockTask({ id: 'task-2', sortOrder: 1 }),
      createMockTask({ id: 'task-3', sortOrder: 2 }),
      createMockTask({ id: 'task-4', sortOrder: 3 }),
    ];

    // Move task-4 to position 1
    const updates = reorderTasks(tasks, 'task-4', 1);

    expect(updates.get('task-2')).toBe(2);
    expect(updates.get('task-3')).toBe(3);
    expect(updates.get('task-4')).toBe(1);
  });
});

describe('Date Utilities', () => {
  it('adds days to date key', () => {
    const result = addDays('2024-01-15', 5);
    expect(result).toBe('2024-01-20');
  });

  it('handles month boundaries', () => {
    const result = addDays('2024-01-30', 5);
    expect(result).toBe('2024-02-04');
  });

  it('handles year boundaries', () => {
    const result = addDays('2023-12-30', 5);
    expect(result).toBe('2024-01-04');
  });

  it('gets week bounds (Sunday start)', () => {
    const { start, end } = getWeekBounds('2024-01-15', 0); // Monday

    expect(start).toBe('2024-01-14'); // Sunday
    expect(end).toBe('2024-01-20'); // Saturday
  });

  it('gets week bounds (Saturday start)', () => {
    const { start, end } = getWeekBounds('2024-01-15', 6); // Monday

    expect(start).toBe('2024-01-13'); // Saturday
    expect(end).toBe('2024-01-19'); // Friday
  });

  it('gets month bounds', () => {
    const { start, end } = getMonthBounds('2024-01-15');

    expect(start).toBe('2024-01-01');
    expect(end).toBe('2024-01-31');
  });

  it('handles February leap year', () => {
    const { start, end } = getMonthBounds('2024-02-15');

    expect(start).toBe('2024-02-01');
    expect(end).toBe('2024-02-29');
  });

  it('handles February non-leap year', () => {
    const { start, end } = getMonthBounds('2023-02-15');

    expect(start).toBe('2023-02-01');
    expect(end).toBe('2023-02-28');
  });
});
