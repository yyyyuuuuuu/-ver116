/* data.js — データ：看護問題候補リスト */

/* =========================================================
   看護問題データ
   ========================================================= */

const nursingProblems = [
  { name: "急性疼痛", category: "疼痛", star: true },
  { name: "慢性疼痛", category: "疼痛", star: false },
  { name: "感染リスク状態", category: "感染", star: true },
  { name: "転倒リスク状態", category: "安全", star: true },
  { name: "不安", category: "心理", star: true },
  { name: "睡眠パターンの乱れ", category: "睡眠", star: false },
  { name: "身体活動性低下", category: "活動", star: true },
  { name: "セルフケア不足", category: "清潔・更衣", star: true },
  { name: "排泄セルフケア不足", category: "排泄", star: false },
  { name: "便秘", category: "排泄", star: true },
  { name: "下痢", category: "排泄", star: false },
  { name: "尿閉", category: "排泄", star: true },
  { name: "栄養摂取不足", category: "栄養", star: true },
  { name: "体液量不足リスク状態", category: "水分", star: false },
  { name: "皮膚統合性障害", category: "皮膚", star: true },
  { name: "褥瘡リスク状態", category: "皮膚", star: true },
  { name: "気道浄化不良", category: "呼吸", star: true },
  { name: "ガス交換障害", category: "呼吸", star: true },
  { name: "活動耐性低下", category: "活動", star: false },
  { name: "知識不足", category: "教育", star: true },
  { name: "自己健康管理促進準備状態", category: "健康管理", star: false }
];

/* =========================================================
   ファイル保存の共通処理

   通常のブラウザ（file://で開いた場合など）では、これまで通り
   <a download> によるダウンロードを使う。
   Claudeのアーティファクトとして開かれている場合（window.claude が
   存在する場合）は、そちらの仕組み上ページ自身がファイルを直接
   ダウンロードさせることができないため、Claude側が提供する
   downloads機能（window.claude.use("downloads")）経由で保存する。
   どちらの環境でも同じ関数を呼べばよいように、ここで吸収する。
   ========================================================= */
async function saveFileForUser(blob, filename) {
  if (typeof window !== "undefined" && window.claude && typeof window.claude.use === "function") {
    try {
      const downloads = await window.claude.use("downloads");
      if (downloads) {
        await downloads.save({ filename, data: blob });
        return true;
      }
    } catch (e) {
      // Claude側の保存に失敗した場合は、下の通常のダウンロードに
      // フォールバックする（declined など、ユーザーが保存しなかった
      // 場合を除く）。
      if (e && e.code === "declined") return false;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
