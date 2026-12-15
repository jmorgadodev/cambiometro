// Ejecuta `worker` sobre `size` elementos con un máximo de `limit` tareas
// simultáneas. La hidratación de entradas estáticas invoca un proceso wrangler
// por archivo, por lo que el paralelismo acotado es lo que mantiene el release
// completo dentro del presupuesto de tiempo de Pages.
export async function runPool(size, limit, worker) {
  if (!Number.isInteger(size) || size < 0) throw new TypeError("INVALID_POOL_SIZE");
  if (!Number.isInteger(limit) || limit < 1) throw new TypeError("INVALID_POOL_LIMIT");
  let cursor = 0;
  let firstError = null;
  async function drain() {
    while (cursor < size && !firstError) {
      const index = cursor;
      cursor += 1;
      try {
        await worker(index);
      } catch (error) {
        firstError ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, size) }, drain));
  if (firstError) throw firstError;
}
