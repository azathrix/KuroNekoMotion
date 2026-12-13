// Scenes consist of plain records and dense numeric/keyframe arrays. Keep
// immutable strings (notably atlas pages) shared and preserve object aliases
// within each snapshot. Delegate non-scene objects to native cloning.
export function copyScene(scene) {
  const seen = new WeakMap();
  function visit(value) {
    if (!value || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? structuredClone(value) : value;
    const saved = seen.get(value);
    if (saved) return saved;
    if (Array.isArray(value)) {
      const result = new Array(value.length);
      seen.set(value, result);
      for (let i=0; i<value.length; i++) if (Object.hasOwn(value, i)) result[i] = visit(value[i]);
      return result;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return structuredClone(value);
    const result = {};
    seen.set(value, result);
    for (const key of Object.keys(value)) {
      if (key === '__proto__') Object.defineProperty(result, key, {value:visit(value[key]),enumerable:true,writable:true,configurable:true});
      else result[key] = visit(value[key]);
    }
    return result;
  }
  return visit(scene);
}
