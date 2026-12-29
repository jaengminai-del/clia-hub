# -*- coding: utf-8 -*-
"""
ebay_builder.py — eBay 1차 컨텐츠 생성 (CLI + 기존 호출부 호환)

실제 생성은 content_gen 엔진이 한다:
  [A] content_gen/model.py             mirror → 공통 블록
  [B] content_gen/media/ebay/spec.json eBay 규격 (글자 크기·색·카드 비율·레이아웃 패턴)
  [C] content_gen/render_html.py       HTML 렌더

사용법:
    python ebay_builder.py <out/slug 디렉토리>              # 미리보기 문서 → ebay_content.html
    python ebay_builder.py <out/slug 디렉토리> --fragment   # eBay 설명란 조각
    python ebay_builder.py <out/slug 디렉토리> --preview    # 브라우저에서 미리보기
    python ebay_builder.py <out/slug 디렉토리> --fragment --medium shopee_lazada   # 다른 매체 규격
"""
import argparse
import json
import re
import webbrowser
from pathlib import Path

import content_gen
from content_gen import generate, assert_no_active_content  # noqa: F401  (assert_* 는 하위 호환용 재노출)


def build_ebay_html(mirror: dict, fragment: bool = False, medium: str = "ebay", listing: dict = None, map_sections: bool = False) -> str:
    """mirror.json → 매체용 HTML (기본 eBay).
    fragment=True: 설명란 삽입용 조각(<style>+컨테이너, 문서 래퍼 없음)
    fragment=False: 브라우저 미리보기용 완전한 HTML 문서"""
    return generate(mirror, medium=medium, fragment=fragment, listing=listing, map_sections=map_sections)


def with_hidden(mirror: dict) -> dict:
    """The mirror with the sections lg-visibility.js put aside, back in page order (same as unhide() there).
    order is a number, '1 - disclaimer' or 'disclaimer-1', so both lists keep their own order and are merged by number."""
    kept = mirror.get("_lg_hidden")
    if not kept:
        return mirror
    no = lambda s: int((re.search(r"\d+", str(s.get("order") or "")) or [0])[0])
    a, b, out = list(kept.get("sections") or []), list(mirror.get("sections") or []), []
    while a or b:
        out.append(a.pop(0) if not b or (a and no(a[0]) <= no(b[0])) else b.pop(0))
    return {**{k: v for k, v in mirror.items() if k != "_lg_hidden"}, "sections": out}


def main():
    ap = argparse.ArgumentParser(description="CCG 컴포넌트 기반 eBay HTML 빌더")
    ap.add_argument("slug_dir", help="크롤러 출력 디렉토리 (out/slug)")
    ap.add_argument("--preview", action="store_true", help="브라우저에서 미리보기")
    ap.add_argument("--fragment", action="store_true", help="eBay 설명란 삽입용 조각 출력 (문서 래퍼 없음)")
    ap.add_argument("--output", "-o", help="출력 HTML 파일명 (기본: ebay_content.html)")
    ap.add_argument("--medium", default="ebay", help="매체 규격 (content_gen/media/<medium>, 기본 ebay)")
    ap.add_argument("--listing", help="리스팅 문구 JSON 경로 (프로모션 맨 위 · 제품 상세 등 맨 아래, 선택)")
    ap.add_argument("--map-sections", action="store_true", help="Include source section identifiers for PDP review")
    ap.add_argument("--with-hidden", action="store_true", help="Include the feature sections kept aside by lg-visibility.js (_lg_hidden)")
    args = ap.parse_args()

    slug_dir = Path(args.slug_dir)
    mirror_file = slug_dir / "mirror.json"
    if not mirror_file.exists():
        print(f"✗ mirror.json이 없습니다: {mirror_file}")
        print("  먼저 pdp_pipeline.py를 실행하여 mirror.json을 생성하세요.")
        return 1

    mirror = json.loads(mirror_file.read_text(encoding="utf-8"))
    if args.with_hidden:
        mirror = with_hidden(mirror)
    output_file = slug_dir / (args.output or "ebay_content.html")
    listing = json.loads(Path(args.listing).read_text(encoding="utf-8")) if args.listing else None
    output_file.write_text(build_ebay_html(mirror, fragment=args.fragment, medium=args.medium, listing=listing, map_sections=args.map_sections), encoding="utf-8")
    print(f"✓ eBay HTML 생성 완료: {output_file}")
    # 마지막 그림 검사 보고 (content_gen.image_audit) — 서버가 읽어 벌크 Review 표시에 쓴다. 검사를 안 했으면 지난 보고를 지운다
    audit_file = output_file.with_suffix(".audit.json")
    if content_gen.LAST_AUDIT is not None:
        audit_file.write_text(json.dumps(content_gen.LAST_AUDIT, ensure_ascii=False), encoding="utf-8")
    elif audit_file.exists():
        audit_file.unlink()

    component_summary = mirror.get("_component_summary", {})
    if component_summary:
        print(f"   사용된 CCG 컴포넌트: {dict(sorted(component_summary.items()))}")
    layout_types = {}
    for s in mirror.get("sections", []):
        lt = s.get("layout_type", "unknown")
        layout_types[lt] = layout_types.get(lt, 0) + 1
    if any(lt != "unknown" for lt in layout_types):
        print(f"   레이아웃 타입 분포: {dict(sorted((k, v) for k, v in layout_types.items() if k))}")

    if args.preview:
        webbrowser.open(f"file://{output_file.absolute()}")
        print("   → 브라우저에서 미리보기 열림")
    return 0


if __name__ == "__main__":
    exit(main())
