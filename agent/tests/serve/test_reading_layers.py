"""Read-only OCR previews, immutable text corrections and authorization inheritance."""

from tests.serve import test_reading
from tests.serve.test_desk import Desk
from tests.serve.test_reading import create, page_url, pdf, upload

client = test_reading.client


def test_corrected_text_keeps_page_image_and_older_edition(client, monkeypatch):
    from misaka.serve import reading_layers

    wid = create(client)
    d = Desk(client, wid)
    sid = upload(client, wid, "县志.pdf", pdf("甲县")).json()["id"]
    path = f"/api/v1/workspaces/{wid}/reading-layers"
    info = client.get(path, params={"sourceId": sid}).json()
    assert info["pages"][11]["label"] == "112"
    prev = client.get(page_url(wid, sid, 12)).json()["text"]
    monkeypatch.setattr(
        reading_layers,
        "_recognize",
        lambda source, workspace, page, language: "校订草稿。",
    )
    draft = client.post(
        path, json={"action": "ocr", "sourceId": sid, "page": 12, "language": "eng"}
    )
    assert draft.json()["text"] == "校订草稿。"
    assert client.get(page_url(wid, sid, 12)).json()["text"] == prev
    save = {
        "action": "save",
        "sourceId": sid,
        "page": 12,
        "text": "核准的校订内容。",
        "base": draft.json()["base"],
        "requestId": "z1",
    }
    assert client.post(path, json={**save, "base": "0" * 64}).status_code == 409
    version = client.post(path, json=save)
    assert version.status_code == 200, version.text
    ref = version.json()["id"]
    assert client.post(path, json=save).json()["id"] == ref
    assert client.post(path, json={**save, "text": "其他文字"}).status_code == 409
    assert client.get(page_url(wid, sid, 12)).json()["text"] == prev
    current = client.get(page_url(wid, ref, 12)).json()
    assert current["text"] == save["text"] and current["printedPage"] == "112"
    assert (
        client.get(page_url(wid, ref, 12, image=True)).content
        == client.get(page_url(wid, sid, 12, image=True)).content
    )
    assert (
        client.get(page_url(wid, ref, 13)).json()["text"]
        == client.get(page_url(wid, sid, 13)).json()["text"]
    )
    assert d.read()["localOnly"] == [ref]
    d.do("privacy", sourceId=ref, localOnly=False)
    assert ref not in d.state["localOnly"]
    d.do("privacy", sourceId=sid, localOnly=True)
    assert set(d.state["localOnly"]) == {sid, ref}
    d.do("privacy", sourceId=ref, localOnly=False, code=403)
    assert (
        client.get(
            path.replace(wid, create(client, "其他项目")), params={"sourceId": ref}
        ).status_code
        == 404
    )


def test_headings_and_plain_pages_are_local(client):
    wid = create(client)
    content = "# 第一章\n" + "原文。" * 1024 + "\n\n第二章 水灾\n这是第二部分。"
    sid = upload(client, wid, "示例.txt", content.encode()).json()["id"]
    path = f"/api/v1/workspaces/{wid}/reading-layers"
    data = client.get(path, params={"sourceId": sid}).json()
    assert [p["heading"] for p in data["pages"]] == ["第一章", "第二章 水灾"]
    assert (
        client.post(
            path, json={"sourceId": sid, "page": 1, "action": "ocr"}
        ).status_code
        == 415
    )
