// 生成AIパスポート（2027年2月試験・新シラバス）の設定と問題。
// 問題は全部オリジナル。公式の例題・本物の試験問題は写していない。
// status が "仮" の問題は、まだ人が確かめていない問題。
window.EXAMS = window.EXAMS || [];
window.EXAMS.push({
  id: "genai-passport",
  name: "生成AIパスポート（2027年2月試験・新シラバス）",
  questionCount: 60,
  minutes: 60,
  passTarget: 0.8,
  character: "blackcat",          // 勉強が進むと育つキャラクター（app.js の CHARACTERS の名前）。書かなければ出さない
  passNote: "公式の基準ではない目安です（合格基準は公表されていません）。",
  // weight は予測であり、公式の配点ではない。決め方は README を見る。
  chapters: [
    { no: 1, name: "AIの基礎と歴史", weight: 4 },
    { no: 2, name: "生成AI", weight: 6 },
    { no: 3, name: "AIエージェント", weight: 7 },
    { no: 4, name: "生成AIのリスク予防・AI倫理・ガバナンス", weight: 10 },
    { no: 5, name: "生成AIの実践と活用事例", weight: 7 }
  ],
  // 問題は exams/genai-passport-exam.js（試験用）と exams/genai-passport-practice.js（練習用）にあります。
  questions: []
});
