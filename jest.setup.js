// Test-only build configuration. These identifiers are not real Drive folders.
process.env.EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID =
  process.env.EXPO_PUBLIC_TASK_FLOWS_DATA_FOLDER_ID || 'testDataFolder123456';
process.env.EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID =
  process.env.EXPO_PUBLIC_TASK_FLOWS_RELEASE_FOLDER_ID || 'testReleaseFolder123456';
process.env.EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY =
  process.env.EXPO_PUBLIC_GOOGLE_DRIVE_API_KEY || 'test-public-drive-api-key';
