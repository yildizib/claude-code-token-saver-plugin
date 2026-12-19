# Token Saver for Claude Code

**Languages:** [English](#english) · [Türkçe](#türkçe)

---

## English

Conservative, **recoverable** token savings for Claude Code (CLI and the desktop app's Code tab). It is built around one rule: *never silently remove information the model might need to decide correctly.* Every intervention is either lossless, or tells the model exactly what was left out and where to get it.

### What it does

| Feature | Hook | Behavior |
|---|---|---|
| **Redundant-read guard** | `PreToolUse(Read)` | Tracks identical reads (same path, offset, limit) of an *unchanged* file. 1st read: allowed. 2nd: allowed with a nudge. 3rd and later: denied with an explanation (use Grep, or a different range). Editing the file, compaction or `/clear` re-allows reading. |
| **Bash output truncation** | `PostToolUse(Bash)` | If `stdout` exceeds 12,000 chars, keeps the head and tail, saves the **full output to disk**, and inserts an explicit marker with the omitted size, the file path and any error/fail/warning lines from the omitted part. `stderr` is never touched. If the file cannot be written, the output is left intact. |
| **JSON minify / log folding** | `PostToolUse(Bash)` | Large valid JSON is minified exactly (lossless). Repetitive logs are folded into `line  [×N]`; error/warning lines are never folded and order is kept. Lossy steps save the full output to disk and say so. Disable with `TOKEN_SAVER_FORMAT=0`. |
| **Repeat output** | `PostToolUse(Bash)` | An identical Bash output (2000+ chars) already in the session's context is replaced by a short pointer to the earlier call. Lossless in information; never applied to subagent results. Switch: `dedup`. |
| **Read: changed lines only / overlap trimming** | `PostToolUse(Read)`, `PreToolUse(Read)` | Re-reading a **changed** file that you read in full before returns only the changed regions (with line numbers and context), marked clearly. A Read whose start or end is already in context is narrowed to the new lines, with a note (repeat the same Read to get everything). Explicit `offset`/`limit` reads and subagents are never rewritten. Switch: `delta` (**on by default**). |
| **Context budget warning** | `PostToolUse(*)` | Keeps a rough running estimate of tool output volume and warns once at 70% and once at 90% of a budget (default 150k tokens). It is a heuristic lower bound, not an exact count. |
| **Side panel** | mod | A "Token Saver" side panel for **this session**, **this project** and **all projects**: estimated tokens saved, Claude's own token usage (read from your session transcripts) and the **percentage saved**. Does not open by itself; `/token-saver usage detail` opens the detail panel on demand and prints the same numbers (all commands: [docs/COMMANDS.md](docs/COMMANDS.md)). Set `TOKEN_SAVER_PANEL=1` if you want it open at every session start. |
| **Switches** | command | `/token-saver status` lists the features; `/token-saver delta close` (or `open`) switches one at runtime, for features `delta`, `dedup`, `format`, `truncate`, `adaptive`, `guard`. Environment variables (e.g. `TOKEN_SAVER_READ_DELTA=0`) override the switch. Everything not switched off keeps working. |
| **Context auto-compact** | mod (`turn.complete`) | When the real context fill (from the engine) reaches the threshold (default **70%**), the mod compacts the conversation between turns with instructions that keep your goal, changed files, decisions and next steps. It fires once per crossing, re-arms 10 points lower, waits 5 minutes between actions and **never clears**. `/token-saver context 0.65` sets the threshold, `context warn` only shows a notice, `context off` disables it. On by default; `TOKEN_SAVER_CONTEXT=0` forces it off. Compaction is lossy and breaks the prompt cache once: that is the price of freeing context. |
| **Adaptive truncation** | `PostToolUse(Bash)` + mod | The fuller the context window, the smaller a Bash output may be before it is truncated: unchanged up to 30% fill, scaling linearly down to half the limits (6k chars) at 70% and above. Uses the real fill the side-panel mod records after each turn; unknown or stale fill means no change, and explicit `TOKEN_SAVER_BASH_*` limits always win. Switch: `adaptive`. |
| **Usage guide (skill)** | skill | `token-saving-guide`: low-risk habits (subagents for noisy exploration, `/clear` between tasks, keeping the prompt cache intact). Loaded on demand, and referenced by budget warnings. |
| **State hygiene** | `SessionStart` | Resets state on `startup`, `clear` and `compact`; prunes files older than 7 days. Injects no context. |

### What it deliberately does **not** do

- No LLM summarization of tool output or conversation (errors compound across steps).
- No silent filtering or rewriting of commands.
- No modification of `Read`, `Grep` or MCP output (their output shapes are not stable enough to change safely).
- It cannot retroactively shrink older tool results: hooks only affect the *next* result.

### Safety properties

- **Fail-open:** any error, bad input or missing file means exit 0 and no output. The plugin cannot block a session.
- **Auditable:** every intervention is appended to `log.jsonl` in the plugin data directory (``npm run stats` summarizes it, including net savings after read-backs).
- **Kill switch:** `TOKEN_SAVER_DISABLE=1` turns every hook off.
- **Zero dependencies**, Node.js 18+ only.

### Install

From GitHub (recommended):

```bash
claude plugin marketplace add yildizib/claude-code-token-saver-plugin
claude plugin install token-saver@token-saver-marketplace
```

Inside a running Claude Code session the same works as slash commands:

```text
/plugin marketplace add yildizib/claude-code-token-saver-plugin
/plugin install token-saver@token-saver-marketplace
```

From a local checkout:

```bash
claude plugin marketplace add /path/to/claude-code-token-saver-plugin
claude plugin install token-saver@token-saver-marketplace
```

Or for a single session while developing:

```bash
claude --plugin-dir /path/to/claude-code-token-saver-plugin
```

### Updating

The marketplace pins the plugin to release tags, so you only receive tagged releases:

```bash
claude plugin marketplace update token-saver-marketplace
claude plugin update token-saver@token-saver-marketplace
```

### Commands and configuration

Every `/token-saver` command, the on/off switches and how to read the report: [docs/COMMANDS.md](docs/COMMANDS.md).

All settings are environment variables. See [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

### Development

```bash
npm test          # unit and hook-level tests (node:test, no dependencies)
npm run stats     # summarize the audit log
claude plugin validate .
```

Design rationale: [docs/DESIGN.md](docs/DESIGN.md). Contributing: [CONTRIBUTING.md](CONTRIBUTING.md). License: [MIT](LICENSE).

---

## Türkçe

Claude Code (CLI ve masaüstü uygulamasındaki Code sekmesi) için temkinli ve **geri döndürülebilir** token tasarrufu. Tek bir kural üzerine kurulu: *modelin doğru karar vermek için ihtiyaç duyabileceği bilgiyi asla sessizce silme.* Her müdahale ya kayıpsızdır ya da modele neyin atıldığını ve nereden alınacağını açıkça söyler.

### Ne yapar

| Özellik | Hook | Davranış |
|---|---|---|
| **Gereksiz tekrar-okuma koruması** | `PreToolUse(Read)` | Değişmemiş bir dosyanın aynı okumasını (aynı yol, offset, limit) sayar. 1. okuma serbest, 2. okuma uyarıyla serbest, 3. ve sonrası açıklamayla reddedilir (Grep veya farklı aralık kullan). Dosya değişirse, compact veya `/clear` olursa tekrar serbest kalır. |
| **Bash çıktısı kırpma** | `PostToolUse(Bash)` | `stdout` 12.000 karakteri aşarsa baş ve sonu tutar, **tam çıktıyı diske kaydeder** ve atlanan miktarı, dosya yolunu ve atlanan bölümdeki error/fail/warning satırlarını içeren açık bir işaret ekler. `stderr`'e dokunulmaz. Dosya yazılamazsa çıktı olduğu gibi bırakılır. |
| **JSON küçültme / log katlama** | `PostToolUse(Bash)` | Büyük geçerli JSON birebir (kayıpsız) küçültülür. Tekrarlayan loglar `satır  [×N]` olarak katlanır; error/warning satırları hiç katlanmaz, sıra korunur. Kayıplı adımlar tam çıktıyı diske kaydeder ve bunu belirtir. `TOKEN_SAVER_FORMAT=0` ile kapatılır. |
| **Tekrar eden çıktı** | `PostToolUse(Bash)` | Oturum bağlamında zaten bulunan, birebir aynı bir Bash çıktısı (2000+ karakter) önceki çağrıya kısa bir işaretçiyle değiştirilir. Bilgi açısından kayıpsızdır; subagent sonuçlarına uygulanmaz. Anahtar: `dedup`. |
| **Read: yalnızca değişen satırlar / örtüşme kırpma** | `PostToolUse(Read)`, `PreToolUse(Read)` | Daha önce tamamını okuduğun bir dosya **değiştiyse**, yeniden okumada yalnızca değişen bölgeler (satır numarası ve bağlamla, açıkça işaretli) döner. Başı ya da sonu zaten bağlamda olan bir Read, yeni satırlara daraltılır ve not düşülür (aynı Read'i tekrarlarsan tamamı gelir). Açık `offset`/`limit` okumaları ve subagent'lar hiç değiştirilmez. Anahtar: `delta` (**varsayılan açık**). |
| **Context bütçe uyarısı** | `PostToolUse(*)` | Tool çıktı hacminin kaba bir tahminini tutar; bütçenin (varsayılan 150k token) %70 ve %90'ında bir kez uyarır. Kesin sayım değil, alt sınır niteliğinde bir tahmindir. |
| **Yan panel** | mod | **Bu oturum**, **bu proje** ve **tüm projeler** için tahmini tasarruf edilen token, Claude'un kendi token kullanımı (oturum transkriptlerinden okunur) ve **tasarruf yüzdesini** gösteren "Token Saver" yan paneli. Kendiliğinden açılmaz; `/token-saver usage detail` isteğe bağlı açar ve aynı sayıları yazdırır (tüm komutlar: [docs/COMMANDS.md](docs/COMMANDS.md)). Her oturum başında açılmasını istersen `TOKEN_SAVER_PANEL=1` ayarla. |
| **Anahtarlar** | komut | `/token-saver status` özellikleri listeler; `/token-saver delta close` (veya `open`) bir özelliği çalışırken açar/kapatır: `delta`, `dedup`, `format`, `truncate`, `adaptive`, `guard`. Ortam değişkenleri (ör. `TOKEN_SAVER_READ_DELTA=0`) anahtarı geçersiz kılar. Kapatılmayan her şey çalışmaya devam eder. |
| **Context otomatik compact** | mod (`turn.complete`) | Gerçek context doluluğu (motordan okunur) eşiğe (varsayılan **%70**) ulaşınca mod, turlar arasında konuşmayı hedefini, değişen dosyaları, kararları ve sonraki adımları koruyan talimatla compact eder. Eşik aşımı başına bir kez tetiklenir, 10 puan düşünce yeniden devreye girer, iki işlem arasında 5 dakika bekler ve **hiçbir zaman clear yapmaz**. `/token-saver context 0.65` eşiği ayarlar, `context warn` yalnızca bildirim gösterir, `context off` kapatır. Varsayılan açık; `TOKEN_SAVER_CONTEXT=0` zorla kapatır. Compact kayıplıdır ve prompt cache'i bir kez bozar: context açmanın bedeli budur. |
| **Uyarlanabilir kırpma** | `PostToolUse(Bash)` + mod | Context penceresi doldukça bir Bash çıktısının kırpılmadan önce alabileceği boyut küçülür: %30 doluluğa kadar değişmez, doğrusal olarak %70 ve üstünde limitlerin yarısına (6k karakter) iner. Yan panel modülünün her turdan sonra kaydettiği gerçek doluluğu kullanır; doluluk bilinmiyor ya da eskiyse değişiklik yapmaz, açıkça verilen `TOKEN_SAVER_BASH_*` limitleri her zaman önceliklidir. Anahtar: `adaptive`. |
| **Kullanım rehberi (skill)** | skill | `token-saving-guide`: düşük riskli alışkanlıklar (gürültülü keşif için subagent, görevler arası `/clear`, prompt önbelleğini bozmamak). İhtiyaç olunca yüklenir. |
| **Durum temizliği** | `SessionStart` | `startup`, `clear` ve `compact` olaylarında durumu sıfırlar; 7 günden eski dosyaları siler. Context'e hiçbir şey eklemez. |

### Bilerek **yapmadıkları**

- Tool çıktısının veya konuşmanın LLM ile özetlenmesi yok (hatalar adım adım birikir).
- Sessiz filtreleme veya komut yeniden yazma yok.
- `Read`, `Grep` veya MCP çıktısına dokunulmaz (çıktı şekilleri güvenle değiştirilecek kadar kararlı değil).
- Eski tool sonuçlarını geriye dönük küçültemez: hook'lar yalnızca *sonraki* sonucu etkiler.

### Güvenlik özellikleri

- **Fail-open:** herhangi bir hata, bozuk girdi veya eksik dosya durumunda çıkış kodu 0 ve çıktı yok. Plugin bir oturumu bloklayamaz.
- **Denetlenebilir:** her müdahale, plugin veri dizinindeki `log.jsonl` dosyasına eklenir (`npm run stats` özetler, geri okumalar düşüldükten sonraki net tasarruf dahil).
- **Acil kapatma:** `TOKEN_SAVER_DISABLE=1` tüm hook'ları kapatır.
- **Sıfır bağımlılık**, yalnızca Node.js 18+.

### Kurulum

GitHub'dan (önerilen):

```bash
claude plugin marketplace add yildizib/claude-code-token-saver-plugin
claude plugin install token-saver@token-saver-marketplace
```

Çalışan bir Claude Code oturumunda aynısı slash komutlarıyla da yapılır:

```text
/plugin marketplace add yildizib/claude-code-token-saver-plugin
/plugin install token-saver@token-saver-marketplace
```

Yerel klasörden:

```bash
claude plugin marketplace add /path/to/claude-code-token-saver-plugin
claude plugin install token-saver@token-saver-marketplace
```

Geliştirirken tek oturum için:

```bash
claude --plugin-dir /path/to/claude-code-token-saver-plugin
```

### Güncelleme

Marketplace plugin'i sürüm etiketlerine sabitler, yani yalnızca etiketli release'leri alırsın:

```bash
claude plugin marketplace update token-saver-marketplace
claude plugin update token-saver@token-saver-marketplace
```

### Komutlar ve yapılandırma

Tüm `/token-saver` komutları, aç/kapat anahtarları ve raporun nasıl okunacağı: [docs/COMMANDS.md](docs/COMMANDS.md) (İngilizce).

Tüm ayarlar ortam değişkenidir. Bkz. [docs/CONFIGURATION.md](docs/CONFIGURATION.md) (İngilizce).

### Geliştirme

```bash
npm test          # birim ve hook seviyesinde testler (node:test, bağımlılık yok)
npm run stats     # denetim log'unu özetle
claude plugin validate .
```

Tasarım gerekçesi: [docs/DESIGN.md](docs/DESIGN.md). Katkı: [CONTRIBUTING.md](CONTRIBUTING.md). Lisans: [MIT](LICENSE).
