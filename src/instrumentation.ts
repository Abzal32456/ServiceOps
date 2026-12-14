/** Runs once when the server starts: refuse to run with a broken configuration (see checkEnvAtStartup). */
export async function register() {
  if (process.env["NEXT_RUNTIME"] === "nodejs") {
    const { checkEnvAtStartup } = await import("./platform/env");
    checkEnvAtStartup();
  }
}
