import { computed } from 'vue'
import { alternateDocumentHash } from '../config/documentation-navigation'

export function useDocumentationLocale() {
  const route = useRoute()
  const isChinese = computed(() => route.path === '/zh' || route.path.startsWith('/zh/'))
  const language = computed(() => isChinese.value ? 'zh-CN' : 'en-US')
  // AI modified: changing language keeps the selected recipe and the current document anchor.
  const alternatePath = computed(() => ({
    path: isChinese.value
      ? route.path.slice('/zh'.length) || '/'
      : route.path === '/' ? '/zh' : `/zh${route.path}`,
    query: route.query,
    hash: alternateDocumentHash(route.path, route.hash),
  }))

  return { alternatePath, isChinese, language }
}
