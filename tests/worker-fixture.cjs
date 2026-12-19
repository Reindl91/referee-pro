function budgetFixture(Budget, env, dayKey = name => name) {
  const objects = new Map();
  return {
    idFromName: dayKey,
    alarmAt: name => objects.get(name)?.alarmAt(),
    fire: name => objects.get(name).fire(),
    get(name) {
      if (!objects.has(name)) {
        const values = new Map();
        let alarm;
        let queue = Promise.resolve();
        const storage = {
          get: async key => Array.isArray(key) ? new Map(key.filter(item => values.has(item)).map(item => [item, values.get(item)])) : values.get(key),
          async put(key, value) {
            if (typeof key === 'string') values.set(key, value);
            else for (const [name, data] of Object.entries(key)) values.set(name, data);
          },
          async list({prefix = ''} = {}) { return new Map([...values].filter(([key])=>key.startsWith(prefix))); },
          async delete(keys) { for (const key of [].concat(keys)) values.delete(key); },
          async deleteAll() { values.clear(); },
          transaction(action) {
            const result = queue.then(() => action(storage));
            queue = result.catch(() => {});
            return result;
          },
          async getAlarm() { return alarm; },
          async setAlarm(value) { alarm = value; }
        };
        const object = new Budget({storage}, env);
        objects.set(name, {object, alarmAt:() => alarm, fire:async () => { alarm = undefined; await object.alarm(); }});
      }
      return {fetch: (url, options) => objects.get(name).object.fetch(new Request(url, options))};
    }
  };
}

module.exports = budgetFixture;
