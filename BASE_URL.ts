// API base URL. Override per environment with VITE_API_BASE_URL (e.g. in a .env
// file or the deploy environment); defaults to production when it is not set, so
// existing builds are unchanged. Must end with a trailing slash.
const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'https://api.ai1.energyosindia.cloud/api/v1/';

export default BASE_URL;
