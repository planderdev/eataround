/**
 * JSON-LD를 <script> 안에 넣을 문자열로 바꾼다.
 * 상품명·본문처럼 DB에서 온 글에 `</script>`가 들어 있어도 태그가 닫히지 않도록 `<`를 유니코드 표기로 바꾼다.
 */
export function jsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}
