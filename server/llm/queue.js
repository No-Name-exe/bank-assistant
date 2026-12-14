// Последовательная очередь: у физлиц GigaChat доступен один параллельный поток.
export function createSerialQueue() {
  let tail = Promise.resolve();
  let pending = 0;

  return {
    get pending() {
      return pending;
    },
    run(task) {
      pending += 1;
      const result = tail.then(task, task);
      tail = result
        .then(
          () => undefined,
          () => undefined
        )
        .finally(() => {
          pending -= 1;
        });
      return result;
    },
  };
}
