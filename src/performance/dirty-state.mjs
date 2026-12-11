const isTrackable = value => {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return true;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** Deeply observes serializable workspace data without wrapping runtime objects. */
export function createDirtyTrackedState(initialState, onMutation = () => {}, options = {}) {
  if (!isTrackable(initialState) || Array.isArray(initialState)) throw new TypeError("A plain PMS workspace object is required.");
  if (typeof onMutation !== "function") throw new TypeError("A mutation callback is required.");
  const ignoredRootKeys = new Set(Array.isArray(options.ignoredRootKeys) ? options.ignoredRootKeys.map(String) : []);
  const proxies = new WeakMap();
  function notify(path, key, operation) {
    if (path.length === 0 && ignoredRootKeys.has(String(key))) return;
    onMutation(path.slice(), key, operation);
  }
  function wrap(value, path) {
    if (!isTrackable(value)) return value;
    const cached = proxies.get(value);
    if (cached) return cached;
    const proxy = new Proxy(value, {
      get(target, key, receiver) {
        const child = Reflect.get(target, key, receiver);
        return isTrackable(child) ? wrap(child, path.concat(String(key))) : child;
      },
      set(target, key, nextValue) {
        const previous = Reflect.get(target, key, target);
        const changed = !Object.is(previous, nextValue);
        const succeeded = Reflect.set(target, key, nextValue, target);
        if (succeeded && changed) notify(path, key, "set");
        return succeeded;
      },
      deleteProperty(target, key) {
        if (!Reflect.has(target, key)) return true;
        const succeeded = Reflect.deleteProperty(target, key);
        if (succeeded) notify(path, key, "delete");
        return succeeded;
      },
      defineProperty(target, key, descriptor) {
        const previous = Reflect.getOwnPropertyDescriptor(target, key);
        const succeeded = Reflect.defineProperty(target, key, descriptor);
        if (succeeded && (!previous || previous.value !== descriptor.value ||
            previous.get !== descriptor.get || previous.set !== descriptor.set ||
            previous.enumerable !== descriptor.enumerable || previous.configurable !== descriptor.configurable ||
            previous.writable !== descriptor.writable)) notify(path, key, "define");
        return succeeded;
      }
    });
    proxies.set(value, proxy);
    proxies.set(proxy, proxy);
    return proxy;
  }
  return wrap(initialState, []);
}
