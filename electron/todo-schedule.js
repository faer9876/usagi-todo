'use strict';

function startOfLocalDay(input) {
  const d = input instanceof Date ? input : new Date(input || Date.now());
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function purgeCompletedTodos(list, day) {
  const today = startOfLocalDay(day || new Date());
  if (!today || !Array.isArray(list)) return Array.isArray(list) ? list : [];

  return list.filter((todo) => {
    if (!todo || !todo.done) return true;
    const completedAt = todo.completedAt ? new Date(todo.completedAt) : null;
    if (!completedAt || Number.isNaN(completedAt.getTime())) {
      return true;
    }
    const completedDay = startOfLocalDay(completedAt);
    return Boolean(completedDay && completedDay.getTime() >= today.getTime());
  });
}

module.exports = {
  startOfLocalDay,
  purgeCompletedTodos,
};
