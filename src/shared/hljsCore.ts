// 显式注册常用语言，避免打包未使用的高亮语法。
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import python from 'highlight.js/lib/languages/python'
import java from 'highlight.js/lib/languages/java'
import go from 'highlight.js/lib/languages/go'
import rust from 'highlight.js/lib/languages/rust'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import csharp from 'highlight.js/lib/languages/csharp'
import sql from 'highlight.js/lib/languages/sql'
import bash from 'highlight.js/lib/languages/bash'
import shell from 'highlight.js/lib/languages/shell'
import json from 'highlight.js/lib/languages/json'
import yaml from 'highlight.js/lib/languages/yaml'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import scss from 'highlight.js/lib/languages/scss'
import markdown from 'highlight.js/lib/languages/markdown'
import diff from 'highlight.js/lib/languages/diff'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import nginx from 'highlight.js/lib/languages/nginx'
import kotlin from 'highlight.js/lib/languages/kotlin'
import swift from 'highlight.js/lib/languages/swift'
import php from 'highlight.js/lib/languages/php'
import ruby from 'highlight.js/lib/languages/ruby'
import ini from 'highlight.js/lib/languages/ini'
import plaintext from 'highlight.js/lib/languages/plaintext'

hljs.registerLanguage('javascript', javascript)
hljs.registerAliases(['js', 'jsx'], { languageName: 'javascript' })
hljs.registerLanguage('typescript', typescript)
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' })
hljs.registerLanguage('python', python)
hljs.registerAliases(['py'], { languageName: 'python' })
hljs.registerLanguage('java', java)
hljs.registerLanguage('go', go)
hljs.registerAliases(['golang'], { languageName: 'go' })
hljs.registerLanguage('rust', rust)
hljs.registerAliases(['rs'], { languageName: 'rust' })
hljs.registerLanguage('c', c)
hljs.registerLanguage('cpp', cpp)
hljs.registerAliases(['c++'], { languageName: 'cpp' })
hljs.registerLanguage('csharp', csharp)
hljs.registerAliases(['cs'], { languageName: 'csharp' })
hljs.registerLanguage('sql', sql)
hljs.registerAliases(['mysql', 'postgresql', 'postgres'], { languageName: 'sql' })
hljs.registerLanguage('bash', bash)
hljs.registerAliases(['sh', 'zsh'], { languageName: 'bash' })
hljs.registerLanguage('shell', shell)
hljs.registerLanguage('json', json)
hljs.registerLanguage('yaml', yaml)
hljs.registerAliases(['yml'], { languageName: 'yaml' })
hljs.registerLanguage('xml', xml)
hljs.registerAliases(['html', 'vue'], { languageName: 'xml' })
hljs.registerLanguage('css', css)
hljs.registerLanguage('scss', scss)
hljs.registerLanguage('markdown', markdown)
hljs.registerAliases(['md'], { languageName: 'markdown' })
hljs.registerLanguage('diff', diff)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerAliases(['docker'], { languageName: 'dockerfile' })
hljs.registerLanguage('nginx', nginx)
hljs.registerLanguage('kotlin', kotlin)
hljs.registerLanguage('swift', swift)
hljs.registerLanguage('php', php)
hljs.registerLanguage('ruby', ruby)
hljs.registerLanguage('ini', ini)
hljs.registerAliases(['toml'], { languageName: 'ini' })
hljs.registerLanguage('plaintext', plaintext)
hljs.registerAliases(['text'], { languageName: 'plaintext' })

export default hljs
