// Fetch exposes the decompressed stream. Count its bytes even if the server
// omits Content-Length or advertises only the compressed size.
export async function readCatalogResponse(response, limit, provider) {
  const tooLarge = () => new TypeError(`${provider} response is too large.`);
  if (!response.ok || Number(response.headers?.get?.('content-length')) > limit) {
    try { await response.body?.cancel(); } catch { /* Keep the original HTTP or size error. */ }
    if (!response.ok) return null;
    throw tooLarge();
  }
  if (!response.body) {
    const text = await response.text();
    if (typeof text !== 'string' || Buffer.byteLength(text) > limit) throw tooLarge();
    return text;
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  // Leaving a ReadableStream's async iterator early cancels the download.
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > limit) throw tooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}
