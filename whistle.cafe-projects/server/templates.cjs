// Assemble repository-owned fragments before browser modules bind their controls.
function renderHtml(source, read) {
  return source.replace(/<!-- include: ((?:features|shared)\/[a-z0-9/-]+\.html) -->/g,
    (_marker, file) => read(file));
}

module.exports = { renderHtml };
