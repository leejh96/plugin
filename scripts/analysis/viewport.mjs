const range = (x, min, max) => Number.isInteger(x) && x >= min && x <= max
export function viewport(url, size = '1366x768') {
  const { protocol, hostname, username, password } = new URL(url)
  if (
    !['http:', 'https:'].includes(protocol) ||
    username ||
    password ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)
  )
    throw Error('로컬 테스트 URL만 입력하세요')
  const match = /^(\d+)x(\d+)$/.exec(size)
  const width = Number(match?.[1]),
    height = Number(match?.[2])
  if (!range(width, 240, 4096) || !range(height, 200, 4096)) throw Error('Invalid viewport')
  return { width, height }
}
