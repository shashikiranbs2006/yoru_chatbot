import path from 'node:path';

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/_$/, '');

export function createSourceResolver(fileIndex) {
  const byName = new Map();
  for (const [name, link] of Object.entries(fileIndex)) {
    if (!/^https:\/\//i.test(link)) continue;
    const basename = path.posix.basename(name);
    const key = slug(basename);
    byName.set(key, byName.has(key) ? null : { label: basename, drive_link: link });
  }
  return (source) => {
    const match = /^(.*?)__page_(\d+)\.json$/i.exec(source || '');
    if (!match) return null;
    const document = byName.get(slug(match[1]));
    return document ? { ...document, page: Number(match[2]) } : null;
  };
}
