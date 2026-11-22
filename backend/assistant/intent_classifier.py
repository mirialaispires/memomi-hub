#!/usr/bin/env python3
"""Rule-based intent classification for Memomi Hub; no model or external API."""

import json
import re
import sys
import unicodedata

MAX_MESSAGE_LENGTH = 2000

ORDER_REFERENCE = re.compile(
    r"(?:pedido|ordem)\s*(?:n(?:umero|ro)?\.?\s*)?#?\s*([a-z0-9][a-z0-9-]{0,39})|#\s*([a-z0-9][a-z0-9-]{0,39})",
    re.IGNORECASE,
)


def normalize(text):
    normalized = unicodedata.normalize("NFD", text.casefold())
    return "".join(char for char in normalized if unicodedata.category(char) != "Mn")


def extract_order_number(message):
    match = ORDER_REFERENCE.search(message)
    if not match:
        return None
    return (match.group(1) or match.group(2)).strip("-.") or None


def extract_product_query(message):
    normalized = normalize(message)
    normalized = re.sub(r"[^a-z0-9-]+", " ", normalized)
    ignored = {
        "a", "ao", "aos", "as", "com", "da", "das", "de", "do", "dos",
        "e", "em", "estoque", "existe", "me", "na", "nas", "no", "nos",
        "o", "os", "para", "por", "preco", "produto", "produtos", "qual",
        "quanto", "tem", "um", "uma", "valor", "vende", "vocês", "voces",
    }
    terms = [term for term in normalized.split() if term not in ignored]
    return " ".join(terms)[:120]


def classify_message(message):
    if not isinstance(message, str) or not message.strip():
        raise ValueError("message must be a non-empty string")
    if len(message) > MAX_MESSAGE_LENGTH:
        raise ValueError("message exceeds maximum length")

    normalized = normalize(message).strip()
    words = set(re.findall(r"[a-z0-9]+", normalized))

    if any(phrase in normalized for phrase in (
        "atendimento humano", "atendente", "falar com uma pessoa",
        "falar com alguem", "quero falar com pessoa", "suporte humano",
    )):
        intent = "atendimento_humano"
    elif words.issubset({"oi", "ola", "bom", "dia", "boa", "tarde", "noite", "tudo", "bem", "obrigado", "obrigada"}):
        intent = "saudacao"
    elif any(term in normalized for term in (
        "prazo", "entrega", "demora", "rastreio", "quando chega", "quando recebo",
    )):
        intent = "consultar_prazo"
    elif "pedido" in words or "ordem" in words or "compra" in words:
        intent = "consultar_pedido"
    elif any(term in normalized for term in (
        "estoque", "disponivel", "disponibilidade", "quantidade", "quantos tem",
    )):
        intent = "consultar_estoque"
    elif any(term in normalized for term in (
        "preco", "valor", "quanto custa", "produto", "produtos", "vende", "tem o ",
    )) or re.search(r"\b(?:tem|procuro|busco)\s+\w+", normalized):
        intent = "consultar_produto"
    elif any(term in normalized for term in (
        "troca", "devolucao", "devolver", "reembolso", "garantia",
        "pagamento", "formas de pagamento", "frete", "envio",
        "horario de atendimento",
    )):
        intent = "faq"
    else:
        intent = "desconhecida"

    return {
        "intent": intent,
        "query": extract_product_query(message) if intent in {"consultar_produto", "consultar_estoque"} else "",
        "order_number": extract_order_number(message) if intent in {"consultar_pedido", "consultar_prazo"} else None,
    }


def main():
    try:
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("request must be an object")
        result = classify_message(payload.get("message"))
        print(json.dumps(result, ensure_ascii=False))
    except (ValueError, json.JSONDecodeError) as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
