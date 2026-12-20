function dateAfterDays(days) {
  const date = new Date(Date.now() + Number(days) * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

module.exports = { dateAfterDays };
