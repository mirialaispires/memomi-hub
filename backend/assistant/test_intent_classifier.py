import unittest

from intent_classifier import classify_message


class IntentClassifierTests(unittest.TestCase):
    def test_classifies_common_store_questions(self):
        cases = {
            "Olá, tudo bem?": "saudacao",
            "Tem estoque do caderno lilás?": "consultar_estoque",
            "Qual o preço do caderno lilás?": "consultar_produto",
            "Vocês têm vestido longo?": "consultar_produto",
            "Qual o status do pedido 12345?": "consultar_pedido",
            "Qual o prazo de entrega do pedido 12345?": "consultar_prazo",
            "Quero falar com uma pessoa": "atendimento_humano",
            "Como faço uma troca?": "faq",
        }
        for message, expected in cases.items():
            with self.subTest(message=message):
                self.assertEqual(classify_message(message)["intent"], expected)

    def test_extracts_query_and_order_reference(self):
        product = classify_message("Tem estoque do Caderno Lilás?")
        self.assertEqual(product["query"], "caderno lilas")
        order = classify_message("Qual o status do pedido #AB-123?")
        self.assertEqual(order["order_number"], "AB-123")

    def test_rejects_empty_or_oversized_messages(self):
        for message in (" ", "x" * 2001):
            with self.subTest(length=len(message)):
                with self.assertRaises(ValueError):
                    classify_message(message)


if __name__ == "__main__":
    unittest.main()
