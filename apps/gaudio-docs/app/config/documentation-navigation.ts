import type { DocumentationNavigationGroup, DocumentationNavigationLink } from '../types/documentation'

const englishGuideLinks: DocumentationNavigationLink[] = [
  { label: 'Getting Started', path: '/guide/getting-started' },
  { label: 'Configuration', path: '/guide/configuration' },
  { label: 'Recipes', path: '/guide/recipes' },
  { label: 'Adaptive Playback', path: '/guide/adaptive-playback' },
  { label: 'Events', path: '/guide/events' },
  { label: 'API Reference', path: '/guide/api-reference' },
]

const chineseGuideLinks: DocumentationNavigationLink[] = [
  { label: '快速开始', path: '/zh/guide/getting-started' },
  { label: '配置', path: '/zh/guide/configuration' },
  { label: '实践配方', path: '/zh/guide/recipes' },
  { label: '自适应播放', path: '/zh/guide/adaptive-playback' },
  { label: '事件', path: '/zh/guide/events' },
  { label: 'API 参考', path: '/zh/guide/api-reference' },
]

// AI modified: pair published IDs per guide so reordering sections never changes their translation.
const guideHeadings: Record<string, readonly [english: string, chinese: string][]> = {
  '/guide/getting-started': [
    ['getting-started', '快速开始'],
    ['install', '安装'],
    ['import-paths', '导入入口'],
    ['compatibility', '兼容性'],
    ['lightweight-playback', '轻量播放'],
    ['create-a-player', '创建播放器'],
    ['constructor-options', '构造参数'],
    ['playback-controls', '播放控制'],
    ['playback-settings', '播放设置'],
    ['time-and-range-state', '时间与-range-状态'],
    ['source-inputs', 'source-输入'],
    ['source-cookbook', 'source-cookbook'],
    ['browser-capabilities', '浏览器能力'],
    ['autoplay-behavior', '自动播放行为'],
    ['audio-analysis', '音频分析'],
  ],
  '/guide/configuration': [
    ['configuration', '配置总览'],
    ['install-only-what-you-use', '只安装实际使用的能力'],
    ['player-options', 'player-参数'],
    ['source-configuration', 'source-配置'],
    ['playlist-configuration', '播放列表配置'],
    ['media-session-configuration', 'media-session-配置'],
    ['analyzer-configuration', 'analyzer-配置'],
    ['adaptive-adapter-configuration', '自适应-adapter-配置'],
    ['runtime-updates', '运行时更新'],
    ['recommended-starting-profiles', '推荐起始-profile'],
  ],
  '/guide/recipes': [
    ['recipes', '场景示例'],
    ['basic-browser-player', '基础浏览器播放器'],
    ['playlist-with-fallback-cdn-and-media-session-metadata', '带备用-cdn-和-media-session-metadata-的播放列表'],
    ['dubbed-or-alternate-audio-tracks', '配音或-alternate-audio-tracks'],
    ['signed-url-source', '签名-url-source'],
    ['local-file-preview', '本地文件预览'],
    ['hls-and-dash-player-with-manual-quality', '带手动音质的-hls-和-dash-播放器'],
    ['live-stream-profile', '直播流-profile'],
    ['runtime-adaptive-tuning', '运行时自适应调优'],
    ['event-telemetry', '事件遥测'],
    ['canvas-spectrum-visualizer', 'canvas-频谱可视化'],
  ],
  '/guide/adaptive-playback': [
    ['adaptive-playback', '自适应播放'],
    ['install', '安装'],
    ['register-adapters', '注册适配器'],
    ['protocol-selection', '协议识别'],
    ['hls-adapter-options', 'hls-adapter-参数'],
    ['dash-adapter-options', 'dash-adapter-参数'],
    ['playback-presets', '播放预设'],
    ['content-types', '内容类型'],
    ['automatic-quality-switching', '自动音质切换'],
    ['manual-quality-selection', '手动音质选择'],
    ['runtime-configuration-updates', '运行时配置更新'],
    ['diagnostics', '诊断'],
    ['scope', '范围'],
  ],
  '/guide/events': [
    ['events', '事件'],
    ['playback-state', '播放状态'],
    ['core-lifecycle-events', '核心生命周期事件'],
    ['time-and-range-events', '时间与-range-事件'],
    ['setting-events', '设置事件'],
    ['adaptive-events', '自适应事件'],
    ['errors', '错误'],
  ],
  '/guide/api-reference': [
    ['api-reference', 'api-参考'],
    ['entry-points', '导入入口'],
    ['liteaudioplayer', 'liteaudioplayer'],
    ['audioplayer', 'audioplayer'],
    // AI modified: preserve the diagnostics section when switching languages.
    ['playbackdiagnostics', 'playbackdiagnostics'],
    ['audioplayeroptions', 'audioplayeroptions'],
    ['audioanalyzer', 'audioanalyzer'],
    ['sources', 'sources'],
    ['events-and-errors', '事件与错误'],
    ['adaptive-playback', '自适应播放'],
    ['hls-entry', 'hls-入口'],
    ['dash-entry', 'dash-入口'],
    ['eventemitter', 'eventemitter'],
  ],
}

export function alternateDocumentHash(path: string, hash: string): string {
  const guidePath = path.replace(/^\/zh\//, '/').replace(/\/$/, '')
  if (!hash || !guidePath.startsWith('/guide/')) {
    return hash
  }

  const isChinese = path.startsWith('/zh/')
  const headingId = hash.slice(1)
  const pair = guideHeadings[guidePath]?.find(([english, chinese]) => (isChinese ? chinese : english) === headingId)
  return pair ? `#${isChinese ? pair[0] : pair[1]}` : ''
}

export function guideNavigation(isChinese: boolean): DocumentationNavigationGroup[] {
  return [{
    label: isChinese ? '指南' : 'Guide',
    links: isChinese ? chineseGuideLinks : englishGuideLinks,
  }]
}

export function guideSurrounding(path: string, isChinese: boolean): {
  next?: DocumentationNavigationLink
  previous?: DocumentationNavigationLink
} {
  const guideLinks = isChinese ? chineseGuideLinks : englishGuideLinks
  const currentIndex = guideLinks.findIndex(guideLink => guideLink.path === path)

  return {
    previous: currentIndex > 0 ? guideLinks[currentIndex - 1] : undefined,
    next: currentIndex >= 0 && currentIndex < guideLinks.length - 1
      ? guideLinks[currentIndex + 1]
      : undefined,
  }
}
