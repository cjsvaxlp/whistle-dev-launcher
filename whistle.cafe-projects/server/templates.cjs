// Assemble repository-owned fragments before browser modules bind their controls.
function renderHtml(source, read) {
  return source.replace(/<!-- include: ((?:features|shared)\/[a-z0-9/-]+\.html) -->/g,
    (_marker, file) => read(file))
    .replace(/<!-- json: (business\/[a-z0-9/-]+\.json) -->/g,
      (_marker, file) => JSON.stringify(JSON.parse(read('../' + file))).replace(/</g, '\\u003c'));
}

module.exports = { renderHtml };
