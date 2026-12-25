<img src="docs/logo.png" width="120" align="right">

# AgntkTrmnl

<a href="https://www.youtube.com/@GyanSkillGain"><img src="docs/gyanskillgain.png" width="72" align="left" alt="GyanSkillGain"></a>

বানিয়েছে **[GyanSkillGain](https://www.youtube.com/@GyanSkillGain)** · ডেভেলপার **Shawon Ahmed**<br>
Gain Knowledge, Gain Skill, Gain in Life · [YouTube এ সাবস্ক্রাইব করুন](https://www.youtube.com/@GyanSkillGain)

<br clear="left">

ফোনের ভিতরে পুরো **Ubuntu** + **Antigravity CLI (`agy`)** + **Claude Code (`claude`)** + **Codex CLI (`codex`)** + **OpenCode (`opencode`)**, এমন টার্মিনালে যেখানে **বাংলা (Kalpurush) আর English দুটোই নিখুঁত** দেখায়।
সাথে Mac/PC তে চলা Antigravity আর Claude Code কে ফোন থেকে **রিমোট কন্ট্রোল** করার শর্টকাট।

অ্যাপ খুললেই সোজা **টার্মিনাল** (হোম ফোল্ডারে) চালু হয়। বাম দিকের **স্লাইডার** (☰) এ সব **হারনেস** — ইনস্টল হয়ে থাকলে এক ট্যাপে চালু, না থাকলে প্রথম ট্যাপেই ইনস্টল — আর ফোল্ডার বেছে খোলার অপশন আছে; উপরের **+** দিয়েও নতুন সেশন খোলা যায়।

<p><img src="docs/menu.png" width="240"> <img src="docs/opencode.png" width="240"> <img src="docs/bvoice.png" width="240"> <img src="docs/about.png" width="240"></p>

## ফোনে ইনস্টল

1. এই রিপোর **Releases → `latest`** পেজ ফোনে খুলুন, **`AgntkTrmnl.apk`** নামান।
2. ইনস্টল করুন (প্রথমবার "অজানা উৎস থেকে ইনস্টল" অনুমতি চাইবে)।
   Android সতর্ক করতে পারে যে অ্যাপটা পুরোনো Android এর জন্য বানানো — এটা ইচ্ছাকৃত (নিচে দেখুন), "Install anyway" চাপুন।
3. অ্যাপ খুলে **Ubuntu সেটআপ করুন** চাপুন (একবারই, ~৩০MB ডাউনলোড)।
4. **✦ Antigravity চালান** চাপুন। প্রথমবার নিজে থেকেই `curl`, `git` ইত্যাদি আর Google এর অফিসিয়াল ইনস্টলার
   (`curl -fsSL https://antigravity.google/cli/install.sh | bash`) দিয়ে `agy` ইনস্টল হবে, তারপর Google লগইন চাইবে —
   লগইন লিংক ফোনের ব্রাউজারে খুলে যাবে।
5. **Claude Code** টাইলে চাপুন। প্রথমবার Anthropic এর অফিসিয়াল ইনস্টলার (`curl -fsSL https://claude.ai/install.sh | bash`,
   ~১২০MB ডাউনলোড) দিয়ে `claude` ইনস্টল হবে, তারপর Claude অ্যাকাউন্টে লগইন চাইবে।
6. **Codex** টাইলে চাপুন। প্রথমবার OpenAI এর অফিসিয়াল npm প্যাকেজের ফোনের জন্য বানানো প্রোগ্রাম (`@openai/codex`,
   ~১৭০MB ডাউনলোড; Node.js লাগে না) নামিয়ে `codex` ইনস্টল হবে, তারপর ChatGPT দিয়ে লগইন বা API key চাইবে।
   Android এ Codex এর sandbox চলে না (Linux namespaces বন্ধ), তাই `~/.codex/config.toml` এ
   `sandbox_mode = "danger-full-access"` বসানো হয় — কমান্ড চালানোর আগে Codex তবুও অনুমতি চায়।
7. **OpenCode** টাইলে চাপুন। প্রথমবার OpenCode 2 এর অফিসিয়াল npm প্যাকেজের প্রোগ্রাম (`@opencode/cli-linux-arm64`, ~১২০MB) দিয়ে
   `opencode` ইনস্টল হবে। `/models` এ মডেল বাছুন (কয়েকটা ফ্রি), `/connect` দিয়ে কোনো provider এ সাইন ইন।
   OpenCode এর স্বাভাবিক পূর্ণ (full-screen) ভিউ খোলে।

## ব্যবহার

অ্যাপের UI ইংরেজিতে; টার্মিনালের লেখায় বাংলা (Kalpurush) পুরোপুরি সাপোর্টেড।

| কাজ | কীভাবে |
|---|---|
| টার্মিনালে টাইপ | টার্মিনালে ট্যাপ করুন — কীবোর্ড খুলবে, প্রতিটা অক্ষর সাথে সাথে টার্মিনালে যাবে |
| Esc, Tab, Ctrl, ^C, তীর | কীবোর্ডের উপরের এক সারির কী-বার; ⌨ বাটনে কীবোর্ড খোলা/বন্ধ |
| Auto-suggestion / auto-complete | লিখতে শুরু করলে আগের কমান্ড ধূসর রঙে দেখায় (→ বা End দিয়ে নিন); Tab = মেনু; বন্ধ করতে `agy-autocomplete off` |
| কাজ শেষের notification | এজেন্টের উত্তর বা লম্বা কমান্ড শেষ হলে notification আসে (যে সেশন দেখছেন সেটা বাদে); ট্যাপ করলে সেই সেশন খোলে। Settings থেকে বন্ধ করা যায় |
| সেশনের নাম | ট্যাবে প্রতিটা সেশনের কাজ দেখায়; ট্যাবে লম্বা চাপ দিয়ে নাম বদলান |
| ফোনের ফাইল | স্লাইডারে **Phone storage → Allow access**, বা Ubuntu তে `setup-storage`; তারপর `/sdcard` আর `~/storage/downloads`, `dcim`, `pictures` … |
| Mac এর রিমোট ড্যাশবোর্ড | স্লাইডারে **Remote control** এর নিচে নামে চাপুন — অ্যাপের ভিতরের নিজস্ব প্যানেলে খোলে |
| পড়া/কপি, পেস্ট, স্ক্রিন পরিষ্কার | স্লাইডারে **This session** এর বাটনগুলো |
| টেক্সট ছোট-বড়, থিম | স্লাইডারের ⚙ → Settings (Midnight / Black / Dracula / Solarized / Paper, কার্সর, Animations) |
| স্ক্রল / কপি | আঙুলে স্ক্রল (মোমেন্টাম সহ); লেখায় লম্বা চাপ = সিলেক্ট, কপি, পেস্ট |
| মেনু বন্ধ করা | স্লাইডার বাঁয়ে টানুন, নিচের শিট উপর থেকে নিচে টানুন |
| কীবোর্ড ঠিকমতো টাইপ না করলে | Settings → Advanced → **Keyboard compatibility mode** |
| AI এর কাজ কোথায় থাকে | স্টোরেজ অনুমতি দিলে ফোনের **AgntkTrmnl** ফোল্ডারে (Files অ্যাপে দেখা যায়) |
| Google Colab | শেলে `colab version` — প্রথমবার নিজেই ইনস্টল হয় |
| বাংলা ভয়েস | `bvoice setkey` (Gemini API key), `bvoice example`, `bvoice make golpo.txt` |
| prompt এর ডিজাইন | Oh-My-Posh ধাঁচের powerline prompt; `agy-prompt frame` (ডিফল্ট: উপরে ফোল্ডার, নিচে লেখা), `calm`, `line` বা `agy-prompt powerline` |
| আবার সেটআপ | Ubuntu তে `agy-setup` / `claude-setup` / `codex-setup` / `opencode-setup` (শুধু apt টুল: `term-setup`) |
| কিছু ঠিকমতো না চললে | Settings → Advanced → **Copy debug log** → চ্যাটে পেস্ট করুন |

অ্যাপ বন্ধ করলেও সেশন চলতে থাকে (নোটিফিকেশনে দেখা যায়); নোটিফিকেশনের "Stop all" দিয়ে থামানো যায়।

### ব্যাকগ্রাউন্ডে চলা

- এজেন্ট বা কমান্ড চলার সময় ফোনের প্রসেসর আর Wi-Fi জাগিয়ে রাখা হয়; সব শেল এক মিনিট শুধু prompt এ বসে থাকলে
  ফোনকে ঘুমাতে দেওয়া হয়, ব্যাটারি বাঁচে।
- প্রথম সেশনে ব্যাটারি অনুমতি চাইলে **Allow** দিন। Xiaomi, Oppo, Vivo, Realme, Samsung ফোনে Recents এ অ্যাপটা **Lock** ও করুন।
- কোনো ট্যাবে "stopped by Android" এলে Android নিজেই প্রোগ্রামটা বন্ধ করেছে। Android 14+ এ
  Developer options → **Disable child process restrictions** চালু করলে এটা কমে।

## Mac/PC এর রিমোট কন্ট্রোল

### Antigravity

অ্যাপে Antigravity শুরু থেকেই **Auto** মোডে চলে: ফাইল লেখা আর সাধারণ কমান্ড নিজে করে, `rm` বা `git push` এর মতো কাজের আগে জিজ্ঞেস করে।
ফোনে Antigravity র sandbox চলে না, তাই এটা **sandbox ছাড়া Auto**; গোপন ফাইল আছে এমন ফোল্ডারে চালাবেন না। বদলাতে: `/config` → Agent Mode।

Mac এর টার্মিনালে `agy --remote-control` (বা চলমান agy তে `/remote-control`) দিন।
তারপর অ্যাপের স্লাইডারে Remote control → **Antigravity** — একই Google অ্যাকাউন্টে লগইন করলে Mac এ চলা সব কাজ দেখা ও কন্ট্রোল করা যায়।
ড্যাশবোর্ড অ্যাপের নিজস্ব প্যানেলে খোলে (ব্রাউজারের URL বার ছাড়া, ← দিয়ে ফেরা)। Google নিরাপত্তার কারণে অ্যাপের
ভিতরের ব্রাউজারে Google লগইন করতে দেয় না — পেজ Google লগইনে গেলে সেই সাইট নিজে থেকেই Chrome ট্যাবে চলে যায়
(পরের বার থেকে সরাসরি)। ঠিকানা Settings এ বদলানো যায়।

### Claude Code

Mac এর টার্মিনালে `claude --remote-control` দিন (বা চলমান Claude Code এ `/remote-control`)। সবসময় চালু রাখতে Claude Code এ
`/config` → **Enable Remote Control for all sessions**। তারপর অ্যাপের স্লাইডারে Remote control → **Claude Code** — একই Claude অ্যাকাউন্টে
(Pro/Max প্ল্যান) লগইন করলে সেশনগুলো দেখা ও কন্ট্রোল করা যায়। অ্যাপের ভিতরে থাকতে "Continue with email" দিয়ে লগইন করুন
(Google দিয়ে লগইন করলে Chrome ট্যাবে খুলবে)।

## কীভাবে কাজ করে

```
web-terminal/   টার্মিনাল UI (TypeScript): headless xterm.js + নিজস্ব DOM renderer
android/        Kotlin অ্যাপ: WebView, JNI PTY, foreground service, Ubuntu ইনস্টলার/লঞ্চার
scripts/        fetch-proot.sh — Termux এর proot বিল্ড jniLibs হিসেবে প্যাক করে
                fetch-blesh.sh — ble.sh (শেলের auto-suggestion) assets এ রাখে
```

- **বাংলা কেন ঠিক দেখায়:** সাধারণ টার্মিনাল প্রতিটা অক্ষর আলাদা ঘরে আঁকে, তাই যুক্তাক্ষর (ক্ষ, স্ত্র) আর কার ভেঙে যায়।
  এখানে প্রতিটা বাংলা অংশ একসাথে ব্রাউজারের text shaper দিয়ে Kalpurush এ আঁকা হয়, তারপর ঠিক যতগুলো ঘর তার জন্য
  বরাদ্দ সেই মাপে বসানো হয় — ফলে বাংলা নিখুঁত, আর বক্স/কলাম/কার্সর গ্রিডেই থাকে (`web-terminal/src/term/renderer.ts`)।
- **Ubuntu:** অফিসিয়াল Ubuntu Base 24.04 অ্যাপের নিজস্ব স্টোরেজে নামিয়ে `proot` দিয়ে চালানো হয় — root লাগে না।
- **targetSdk 28:** Android 10+ এ নতুন target এর অ্যাপ নিজের নামানো ফাইল চালাতে পারে না; Ubuntu চালাতে এটা লাগে
  (Termux ও একই কাজ করে)। তাই অ্যাপটা Play Store এ নয়, সরাসরি APK হিসেবে দেওয়া হয়।

## নিজে বিল্ড করা

```bash
cd web-terminal && npm ci && npm run build && cd ..
scripts/fetch-proot.sh            # লাগবে: curl, ar, tar
scripts/fetch-blesh.sh            # auto-suggestion; এটা ছাড়া বিল্ড থেমে যাবে
cd android && ./gradlew assembleRelease
```

প্রতিবার push এ GitHub Actions নিজেই APK বানিয়ে `latest` রিলিজে দেয় (`.github/workflows/android.yml`)।
রিলিজ সই করার key রিপোতে নেই: `~/.config/agntktrmnl/keystore.properties` থেকে (বা CI এর secret থেকে) আসে। নিজে বিল্ড করলে আপনার কম্পিউটারের debug key দিয়ে সই হয় — চলবে, তবে রিলিজের APK এর উপরে ইনস্টল হবে না।

CI তে একটা Android emulator এ অ্যাপের **self test** চলে: Ubuntu নামানো → proot দিয়ে চালু → `agy-setup` (apt + অফিসিয়াল ইনস্টলার) → `agy --version`
+ `claude-setup` → `claude --version`
→ তারপর আসল UI দিয়ে `agy` আর Claude Code খুলে তাদের স্ক্রিন আঁকা হচ্ছে কিনা, কীবোর্ডে টাইপ করা লেখা শেলে পৌঁছায় কিনা, আর `/sdcard` এ ফোনের ফাইল দেখা যায় কিনা যাচাই। Web UI এর e2e টেস্টও (Chromium, আসল bash) CI তে চলে।
নিজে চালাতে: debug APK ইনস্টল করে `adb shell am start -n com.sabidyut.agyterm/.MainActivity --ez selftest true`, লগ: `adb logcat -s AgySelfTest`।

ব্রাউজারে UI ডেভেলপমেন্ট (আসল bash সহ, শুধু localhost এ):

```bash
cd web-terminal
npm run devbridge &          # 127.0.0.1:7681
npm run dev                  # তারপর Vite এর URL খুলুন
node dev/e2e.mjs             # end-to-end চেক (playwright লাগবে)
```

## লাইসেন্স / ক্রেডিট

- Kalpurush ফন্ট — Avro Font Development Project, OmicronLab (SIL OFL 1.0); JetBrains Mono, Noto Sans Symbols (SIL OFL 1.1)
- ble.sh — Koichi Murase (BSD-3-Clause)
- proot — Termux প্যাকেজ (GPL-2.0), xterm.js (MIT), Apache Commons Compress (Apache-2.0)
- Antigravity CLI Google এর, Claude Code Anthropic এর, Codex CLI OpenAI এর, OpenCode তার নির্মাতাদের; এই অ্যাপ শুধু তাদের অফিসিয়াল ইনস্টলার / প্যাকেজ চালায়।
