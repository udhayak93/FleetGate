export const INITIAL_PROFILES = [
  {
    id: 'usr_admin_01',
    email: 'admin@gmail.com',
    full_name: 'System Admin',
    role: 'admin',
    password: 'Staff@2026',
    is_active: true,
    created_at: new Date().toISOString(),
  },
  {
    id: 'usr_staff_01',
    email: 'staff@gmail.com',
    full_name: 'Gate Security Staff',
    role: 'staff',
    password: 'Staff@123',
    is_active: true,
    created_at: new Date().toISOString(),
  }
];

// No dummy lorries - starts completely clean for private live operations
export const INITIAL_LORRIES = [];

// No dummy movements - starts completely clean for private live operations
export const INITIAL_MOVEMENTS = [];
