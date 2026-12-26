import { demoPackageSchema, type DemoPackage } from '@cs2dak/contract';

export function parsePackageJson(text: string): unknown {
  return JSON.parse(text);
}

/**
 * 已校验过的 DemoPackage 打标，避免对同一对象重复跑整包 zod 解析。
 * 单场 facts 抽取里 buildOpeningTrails（每选手一次）/ workspace / 各 extract* 都会
 * 再调 normalizeDemoPackage(pkg)；已规范化对象直接复用即可（zod parse 对已验证对象幂等）。
 */
const normalized = new WeakSet<object>();

export function normalizeDemoPackage(input: unknown): DemoPackage {
  if (typeof input === 'object' && input !== null && normalized.has(input)) {
    return input as DemoPackage;
  }
  const pkg = demoPackageSchema.parse(input);
  normalized.add(pkg);
  return pkg;
}
