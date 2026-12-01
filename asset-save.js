// Persisted entities have stable IDs, including records upgraded from the original plan.
export function mergePlans(base, local, remote) {
  const conflicts = [];
  const equal = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => equal(a[key], b[key]));
  };
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  function visit(a, b, c, path) {
    if (equal(a, b)) return c;
    if (equal(a, c) || equal(b, c)) return b;
    if ([a, b, c].every(value => Array.isArray(value) && value.every(row => plain(row) && row.id))) {
      const maps = [a, b, c].map(rows => new Map(rows.map(row => [row.id, row])));
      const ids = [...new Set([...c, ...b, ...a].map(row => row.id))];
      return ids.map(id => visit(...maps.map(map => map.get(id)), [...path, id])).filter(Boolean);
    }
    if ([b, c].every(plain) && (a === undefined || plain(a))) {
      const source = a ?? {};
      const keys = new Set([...Object.keys(source), ...Object.keys(b), ...Object.keys(c)]);
      return Object.fromEntries([...keys].flatMap(key => {
        const value = visit(source[key], b[key], c[key], [...path, key]);
        return value === undefined ? [] : [[key, value]];
      }));
    }
    conflicts.push(path.join('.'));
    return b;
  }
  const plan = visit(base, local, remote, []);
  if (!plan.scenarios.length) {
    conflicts.push('scenarios');
    plan.scenarios = local.scenarios;
  }
  return {plan, conflicts};
}

export function createAutoSave({read, write, snapshot, reconcile, report, delay = 450}) {
  let base;
  let revision;
  let timer;
  let running = false;
  let pending = false;
  let blocked = false;
  let conflictBase;
  let conflictRemote;

  const setBase = (plan, rev) => {
    base = structuredClone(plan);
    revision = rev;
  };
  const schedule = () => {
    clearTimeout(timer);
    if (!blocked) timer = setTimeout(flush, delay);
  };
  function change() {
    pending = true;
    if (blocked) return;
    report('pending');
    schedule();
  }
  async function flush() {
    clearTimeout(timer);
    if (running || blocked || !pending || snapshot() === null) return;
    running = true;
    pending = false;
    let reread = false;
    try {
      report('saving');
      const submitted = structuredClone(snapshot());
      const result = await write(submitted, revision);
      if (result === null) {
        const remote = await read();
        const live = snapshot();
        if (live === null) {
          pending = true;
          return;
        }
        const merged = mergePlans(base, live, remote.plan);
        if (merged.conflicts.length) {
          conflictBase = structuredClone(base);
          conflictRemote = remote;
          blocked = true;
          pending = true;
          report('conflict', merged.conflicts);
          return;
        }
        setBase(remote.plan, remote.revision);
        reconcile(merged.plan);
        reread = true;
        pending = true;
        report('pending');
      } else {
        setBase(submitted, result);
        report(pending ? 'pending' : 'saved');
      }
    } catch {
      blocked = true;
      pending = true;
      report('failed');
    } finally {
      running = false;
      if (pending && !blocked && (reread || snapshot() !== null)) schedule();
    }
  }
  function retry() {
    if (conflictRemote) return;
    blocked = false;
    return flush();
  }
  function resolve(keepLocal) {
    if (!conflictRemote || snapshot() === null) return;
    const remote = conflictRemote;
    const live = snapshot();
    // When keeping remote at conflicts, reverse merge precedence while preserving independent edits.
    const result = keepLocal ? mergePlans(conflictBase, live, remote.plan) : mergePlans(conflictBase, remote.plan, live);
    reconcile(result.plan);
    setBase(remote.plan, remote.revision);
    conflictRemote = null;
    blocked = false;
    pending = true;
    return flush();
  }
  return {setBase, change, flush, retry, resolve, isPending: () => pending || running, base: () => ({plan: base, revision})};
}
