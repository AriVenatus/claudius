export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface VideoResult {
  title: string;
  url: string;
  channel: string;
  thumbnail: string;
}

type Fetch = typeof fetch;

/** Tavily web search. https://docs.tavily.com */
export async function tavilySearch(apiKey: string, query: string, f: Fetch = fetch): Promise<SearchResult[]> {
  const res = await f('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, max_results: 5 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`tavily ${res.status}`);
  const data = (await res.json()) as { results?: { title: string; url: string; content: string }[] };
  return (data.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.content.slice(0, 500) }));
}

/** YouTube Data API v3 search (search.list has its own quota of 100 calls/day). */
export async function youtubeSearch(apiKey: string, query: string, max = 3, f: Fetch = fetch): Promise<VideoResult[]> {
  const url = new URL('https://www.googleapis.com/youtube/v3/search');
  url.search = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: String(max), q: query, key: apiKey }).toString();
  const res = await f(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`youtube ${res.status}`);
  const data = (await res.json()) as {
    items?: { id: { videoId: string }; snippet: { title: string; channelTitle: string; thumbnails: { high?: { url: string }; default?: { url: string } } } }[];
  };
  return (data.items ?? []).map((i) => ({
    title: decodeEntities(i.snippet.title),
    url: `https://www.youtube.com/watch?v=${i.id.videoId}`,
    channel: i.snippet.channelTitle,
    thumbnail: i.snippet.thumbnails.high?.url ?? i.snippet.thumbnails.default?.url ?? '',
  }));
}

function decodeEntities(s: string): string {
  return s.replace(/&(amp|quot|#39|lt|gt);/g, (_, e) => ({ amp: '&', quot: '"', '#39': "'", lt: '<', gt: '>' })[e as 'amp']!);
}

/** GIPHY search: page links of the top GIFs (Discord shows them animated). https://developers.giphy.com/docs/api/endpoint#search */
export async function giphySearch(apiKey: string, query: string, lang: string, f: Fetch = fetch): Promise<string[]> {
  const url = `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(apiKey)}&q=${encodeURIComponent(query)}&limit=8&rating=pg-13&lang=${lang}`;
  const res = await f(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`giphy ${res.status}`);
  const data = (await res.json()) as { data?: { url: string }[] };
  return (data.data ?? []).map((g) => g.url);
}
