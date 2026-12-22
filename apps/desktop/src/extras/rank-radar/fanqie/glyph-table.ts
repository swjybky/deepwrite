/**
 * Fanqie serves common characters as private-use code points and draws them
 * with a web font. This table was matched glyph by glyph against Source Han
 * Sans for the font below and checked by eye; a space marks a code point the
 * font does not define.
 */
export const FANQIE_GLYPH_FONT = "dc027189e0ba4cd";
const FIRST_CODE_POINT = 0xe3e8;
const GLYPHS =
  "D在主特家军然表场4要只v和 6别还g现儿岁  此象月3出战工相o男直失世F都平文什VO将真T那当 会立些u是十张学气大爱两" +
  "命全后东性通被1它乐接而感车山公了常以何可话先pi叫轻M士w着变尔快l个说少色里安花远7难师放t报认面道S 克地度I好机U民" +
  "写把万同水新没书电吃像斯5为y白几日教看但第加候作上拉住有法r事应位利你声身国问马女他Y比父xAHNsX边美对所金活回意到z" +
  "从j知又内因点Q三定8Rb正或夫向德听更 得告并本q过记L让打f人就者去原满体做经K走如孩cG给使物 最笑部 员等受k行一条" +
  "果动光门头见往自解成处天能于名其发总母的死手入路进心来h时力多开已许d至由很界n小与Z想代么分生口再妈望次西风种带J 实情才" +
  "这 E我神格长觉间年眼无不亲关结0友信下却重己老2音字m呢明之前高PB目太e9起稜她也W用方子英每理便四数期中C外样a海们任";

/** Replaces a character the table does not cover. */
export const UNREADABLE_CHARACTER = "□";

const PRIVATE_USE = /[\ue000-\uf8ff]/g;

export function decodeFanqieText(text: string): string {
  return text.replace(PRIVATE_USE, (character) => {
    const decoded = GLYPHS[character.charCodeAt(0) - FIRST_CODE_POINT];
    return decoded && decoded !== " " ? decoded : UNREADABLE_CHARACTER;
  });
}
