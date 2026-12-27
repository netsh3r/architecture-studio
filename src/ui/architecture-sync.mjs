export function followArchitecture(projectId, pull) {
  const query = projectId ? '?project=' + projectId : ''
  const stream = new EventSource('/architecture-events' + query)
  let timer

  function checkEvery(delay) {
    clearInterval(timer)
    timer = setInterval(pull, delay)
  }

  function resume() {
    if (!document.hidden) pull()
  }

  stream.onmessage = pull
  stream.onopen = () => checkEvery(15000)
  stream.onerror = () => checkEvery(1000)
  document.addEventListener('visibilitychange', resume)
  checkEvery(1000)
  pull()

  return () => {
    stream.close()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', resume)
  }
}
