export type TenantMembershipRole = 'OWNER' | 'TENANT_ADMIN' | 'OPERATOR' | 'DRIVER' | 'VIEWER';
export type TenantMembershipStatus = 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'INACTIVE' | 'REVOKED';
export type TenantInvitationStatus = 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';

export interface TenantMember {
  membership_id: string;
  tenant_id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: TenantMembershipRole;
  status: TenantMembershipStatus;
  created_at: string;
  updated_at: string;
  granted_permissions: string[];
  revoked_permissions: string[];
  effective_permissions: string[];
  permissions_version: number;
  avatar_version?: string;
}

export interface PermissionCatalogItem {
  code: string;
  module: string;
  display_name: string;
  description: string;
  driver_only: boolean;
}

export interface PermissionCatalog {
  permissions: PermissionCatalogItem[];
  system_role_defaults: Record<string, string[]>;
  tenant_role_templates: Record<string, string[]>;
}

export interface TenantInvitation {
  id: string;
  tenant_id: string;
  driver_id?: string;
  email: string;
  role: TenantMembershipRole;
  status: TenantInvitationStatus;
  invited_by: string;
  expires_at: string;
  created_at: string;
}

export interface InviteMemberResponse {
  id: string;
  tenant_id: string;
  driver_id?: string;
  email: string;
  role: TenantMembershipRole;
  status: TenantInvitationStatus;
  invite_token: string;
  expires_at: string;
  created_at: string;
}

export const MEMBER_ROLE_LABEL: Record<TenantMembershipRole, string> = {
  OWNER: 'Chủ sở hữu',
  TENANT_ADMIN: 'Quản trị viên',
  OPERATOR: 'Nhân viên vận hành',
  DRIVER: 'Tài xế',
  VIEWER: 'Người xem',
};

export const PERMISSION_MODULE_LABEL: Record<string, string> = {
  orders: 'Đơn hàng',
  dispatch: 'Điều phối & Lộ trình',
  fleet: 'Tài xế & Phương tiện',
  warehouses: 'Kho & Điểm lấy hàng',
  analytics: 'Báo cáo & Phân tích',
  sla: 'Cảnh báo & SLA',
  members: 'Nhân sự & Phân quyền',
  settings: 'Cấu hình doanh nghiệp',
  billing: 'Gói cước & Hóa đơn',
  integrations: 'API & Webhook',
  notifications: 'Thông báo',
  support: 'Hỗ trợ & Trợ lý AI',
};

export function accountRoleLabel(role?: string | null): string {
  if (role === 'SYSTEM_ADMIN') return 'Quản trị viên hệ thống';
  if (role === 'USER') return 'Người dùng';
  return MEMBER_ROLE_LABEL[role as TenantMembershipRole] ?? 'Vai trò chưa xác định';
}

export const MEMBER_STATUS_LABEL: Record<TenantMembershipStatus, string> = {
  ACTIVE: 'Đang hoạt động',
  PENDING: 'Chờ kích hoạt',
  SUSPENDED: 'Đã tạm khóa',
  INACTIVE: 'Ngừng hoạt động',
  REVOKED: 'Đã thu hồi',
};

export const MEMBER_STATUS_COLOR: Record<TenantMembershipStatus, string> = {
  ACTIVE: 'bg-slate-100 text-slate-700 border-slate-200',
  PENDING: 'bg-slate-100 text-slate-700 border-slate-200',
  SUSPENDED: 'bg-slate-100 text-slate-700 border-slate-200',
  INACTIVE: 'bg-slate-100 text-slate-600 border-slate-200',
  REVOKED: 'bg-slate-100 text-slate-600 border-slate-200',
};
