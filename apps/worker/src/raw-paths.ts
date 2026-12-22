// Kept apart from their modules so that the Access gate can name them
// without pulling the modules in.

/** Where Git clones from and pushes to. */
export const GIT_BASE_PATH = "/api/git/";
/** Where files are read and uploaded. */
export const MEDIA_BASE_PATH = "/media/";
/** Where opened apps are served, by an address only their opener has. */
export const APP_BASE_PATH = "/_app/";
