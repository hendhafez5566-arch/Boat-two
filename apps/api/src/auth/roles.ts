import type { Role } from '../common/types';

export const ROLE_MATRIX = {
  all: ['owner', 'admin', 'agent'],
  manage: ['owner', 'admin'],
  owner: ['owner'],
} as const satisfies Record<string, readonly Role[]>;

export function rolesFor(roles: readonly Role[] | undefined): readonly Role[] {
  if (roles?.length === 3 && ROLE_MATRIX.all.every((role) => roles.includes(role))) return ROLE_MATRIX.all;
  if (roles?.length === 2 && roles.includes('owner') && roles.includes('admin')) return ROLE_MATRIX.manage;
  if (roles?.length === 1 && roles[0] === 'owner') return ROLE_MATRIX.owner;
  throw new Error('Unsupported route role declaration');
}
