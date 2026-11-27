import 'dotenv/config';
import type { UserRole } from '../src/shared/types';

export const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
export const demoAccountsEnabled = process.env.ENABLE_DEMO_ACCOUNTS === 'true' ||
  (!isProduction && process.env.ENABLE_DEMO_ACCOUNTS !== 'false');
export const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();

export const demoAccountIds: Record<UserRole, string> = {
  cargo_owner: 'user-owner-a',
  vessel_operator: 'user-operator-1',
  port_operator: 'user-port-1',
  admin: 'user-admin-1',
};

export function canUseAccount(userId: string): boolean {
  return demoAccountsEnabled || !Object.values(demoAccountIds).includes(userId);
}
