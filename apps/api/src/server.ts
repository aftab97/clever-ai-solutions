// Entry point. One image, two services: the API (default) and the headless-browser renderer (RENDERER_MODE=true).
if (process.env.RENDERER_MODE === "true") {
  const { startRenderer } = await import("./renderer-server");
  await startRenderer();
} else {
  const { startApi } = await import("./api-server");
  await startApi();
}
export {};
