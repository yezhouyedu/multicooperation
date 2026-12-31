import { BadRequestException } from '@nestjs/common';

export function validateNumericAnswers(items: Array<{ code: string; type: string; required?: boolean; min?: number; max?: number }>, answers: Record<string, unknown>) {
  for (const item of items) {
    if (item.type !== 'number') continue;
    const value = answers[item.code];
    if (value === undefined || value === null || String(value).trim() === '') {
      if (item.required) throw new BadRequestException(`${item.code} 请填写数字`);
      continue;
    }
    if (!['string', 'number'].includes(typeof value)) throw new BadRequestException(`${item.code} 数字无效`);
    const number = Number(value);
    if (!Number.isFinite(number) || number < Math.max(0, item.min ?? 0) || (item.max !== undefined && number > item.max)) {
      throw new BadRequestException(`${item.code} 请输入符合范围的非负数字`);
    }
  }
}

// Historical MC3-02 was multi-select. Only enforce the single-choice contract on the new item.
export function validateRecognition(items: Array<{ code: string; type: string; options?: string[] }>, answers: Record<string, unknown>, draft = false) {
  const item = items.find(entry => entry.code === 'MC3-02' && entry.type === 'single');
  const value = answers['MC3-02'];
  if (!item || (draft && value === undefined)) return;
  if (typeof value !== 'string' || !item.options?.includes(value)) {
    throw new BadRequestException('MC3-02 请选择一项有效答案');
  }
}
