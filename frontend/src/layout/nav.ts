import type { Feature } from '../app/auth'

export type ModuleGroup = { code: string; name: string; group: string; groupName: string; items: Feature[] }

export function groupFeatures(features: Feature[]): ModuleGroup[] {
  const out: ModuleGroup[] = []
  features
    .filter((f) => f.screen_type !== 'PERM')
    .forEach((f) => {
      let g = out.find((x) => x.code === f.module_code)
      if (!g) out.push((g = { code: f.module_code, name: f.module_name, group: f.group_code, groupName: f.group_name, items: [] }))
      g.items.push(f)
    })
  return out
}
