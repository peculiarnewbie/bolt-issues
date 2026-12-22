/**
 * Where Git clones from and pushes to. Kept apart from the Git module so
 * the Access gate can name it without pulling the module in.
 */
export const GIT_BASE_PATH = "/api/git/";
