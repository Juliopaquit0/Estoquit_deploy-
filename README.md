# Estoquit — Protótipo Organizado

Estrutura limpa e comentada para a equipe (**Gabriel** no Front-end e **Julio** no Back-end).

## Estrutura de pastas
```
estoquit/
├── app.py                  # Back-end Flask conectado ao MySQL
├── requirements.txt        # Dependências Python
├── manifest.webmanifest    # Configuração PWA
├── icon.svg                # Ícone do aplicativo
├── templates/
│   └── index.html          # Interface principal (Validades, Acabando, Fiado e Relatório Diário)
└── static/
    ├── style.css           # Estilos
    └── style.js            # Lógica do front-end comentada
```

## Como rodar localmente
1. Instale as dependências:
   ```bash
   pip install -r requirements.txt
   ```
2. Em `app.py`, ajuste `DB_CONFIG["password"]` com a senha do seu MySQL Server 8.0.
3. Inicie o servidor:
   ```bash
   python app.py
   ```
4. Abra no navegador: `http://127.0.0.1:5000`
