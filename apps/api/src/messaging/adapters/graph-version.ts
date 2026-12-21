const version = process.env.META_GRAPH_VERSION ?? 'v21.0';
if (!/^v[0-9]+\.[0-9]+$/.test(version)) throw new Error('Invalid META_GRAPH_VERSION');
export const GRAPH = 'https://graph.facebook.com/' + version;
