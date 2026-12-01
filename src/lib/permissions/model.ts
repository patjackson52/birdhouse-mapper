export interface UserPermissions {
  items: { view: boolean; create: boolean; edit_any: boolean; edit_assigned: boolean; delete: boolean };
  updates: { view: boolean; create: boolean; edit_own: boolean; edit_any: boolean; delete: boolean };
  attachments: { upload: boolean; delete_own: boolean; delete_any: boolean };
  isAdmin: boolean;
}

export const EMPTY_PERMISSIONS: UserPermissions = {
  items: { view: false, create: false, edit_any: false, edit_assigned: false, delete: false },
  updates: { view: false, create: false, edit_own: false, edit_any: false, delete: false },
  attachments: { upload: false, delete_own: false, delete_any: false },
  isAdmin: false,
};

export const ADMIN_PERMISSIONS: UserPermissions = {
  items: { view: true, create: true, edit_any: true, edit_assigned: true, delete: true },
  updates: { view: true, create: true, edit_own: true, edit_any: true, delete: true },
  attachments: { upload: true, delete_own: true, delete_any: true },
  isAdmin: true,
};
