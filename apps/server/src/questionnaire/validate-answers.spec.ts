import { validateNumericAnswers, validateRecognition } from './validate-answers';

describe('questionnaire numeric answers', () => {
  const items = [{ code: 'DEMO-01', type: 'number', required: true, min: 0 }];
  it.each([-1, '-3', 'NaN', 'Infinity', {}, [], '', null])('rejects invalid value %p', (value) => {
    expect(() => validateNumericAnswers(items, { 'DEMO-01': value })).toThrow();
  });
  it.each([0, '0', 22, '1.5'])('accepts nonnegative finite %p', (value) => {
    expect(() => validateNumericAnswers(items, { 'DEMO-01': value })).not.toThrow();
  });
});

it('accepts one exact choice, incomplete drafts and legacy multi answers only under their own schema', () => {
  const item = { code: 'MC3-02', type: 'single', options: ['x', 'y'] };
  for (const value of [undefined, null, ['x'], ['x', 'y'], 'other']) {
    expect(() => validateRecognition([item], { 'MC3-02': value })).toThrow();
  }
  validateRecognition([item], {}, true);
  validateRecognition([item], { 'MC3-02': 'x' });
  validateRecognition([{ ...item, type: 'multi' }], { 'MC3-02': ['x', 'y'] });
});
