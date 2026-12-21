/**
 * Course / task page locators (Chinese subject, units, task detail).
 */
import { defineLocators } from '../types.ts';

export default defineLocators({
  schoolLifeUnit: {
    description: '"School Life" unit on the Chinese course page',
    aliases: ['school life', 'unit 1', '学校生活', '单元'],
    strategies: [
      { kind: 'testId', value: 'course.unit.school_life' },
      { kind: 'accessibilityLabel', value: '学校生活，共 3 课时，收起' }, // exact content-desc; changes when collapsed
      { kind: 'text', value: '学校生活' }, // stable text fallback
    ],
  },
  firstTask: {
    description: 'First concrete task "大青树下的小学"',
    aliases: ['first task', 'first lesson', '大青树下的小学', '第一课'],
    strategies: [
      { kind: 'testId', value: 'course.task.daqingshu' },
      { kind: 'accessibilityLabel', value: '大青树下的小学' },
    ],
  },
  taskTitle: {
    description: 'Title on the task detail page',
    aliases: ['task title', 'lesson title', '任务标题', '课文标题'],
    strategies: [
      { kind: 'testId', value: 'task.title' },
      { kind: 'iosPredicate', value: 'label == "大青树下的小学"' },
      { kind: 'text', value: '大青树下的小学' },
    ],
  },
});
