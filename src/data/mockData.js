export const INITIAL_PROFILES = [
  {
    id: 'usr_exec_management',
    email: 'staff@gmail.com',
    full_name: 'Management Executive',
    role: 'admin',
    is_active: true,
    created_at: new Date().toISOString(),
  },
  {
    id: 'usr_staff_01',
    email: 'staff@gmail.com',
    full_name: 'Gate Security Staff',
    role: 'staff',
    is_active: true,
    created_at: new Date().toISOString(),
  }
];

// No dummy lorries - starts completely clean for private live operations
export const INITIAL_LORRIES = [];

// No dummy movements - starts completely clean for private live operations
export const INITIAL_MOVEMENTS = [];
