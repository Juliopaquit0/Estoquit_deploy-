from flask import (
    Flask,
    render_template,
    request,
    session,
    redirect,
    url_for,
    jsonify,
    flash,
    send_from_directory
)

from dotenv import load_dotenv
load_dotenv()
import os
from datetime import date, datetime
from functools import wraps
import psycopg2
from psycopg2 import Error, IntegrityError
from psycopg2.extras import RealDictCursor

from werkzeug.security import (
    generate_password_hash,
    check_password_hash
)


# =========================================================
# CONFIGURAÇÃO
# =========================================================

app = Flask(
    __name__,
    template_folder="templates",
    static_folder="static"
)

app.secret_key = os.getenv(
    "SECRET_KEY",
    "estoquit_chave_secreta_trocar_em_producao"
)

# URL de conexão do Supabase (configurada na variável DATABASE_URL no Render)
DATABASE_URL = os.getenv("DATABASE_URL")


# =========================================================
# CONEXÃO COM POSTGRESQL (SUPABASE)
# =========================================================

def conectar_banco():
    """Abre e retorna uma nova conexão com o banco de dados PostgreSQL (Supabase)."""
    if not DATABASE_URL:
        raise Error("A variável de ambiente DATABASE_URL não está configurada.")

    conexao = psycopg2.connect(
        DATABASE_URL,
        cursor_factory=RealDictCursor
    )
    conexao.autocommit = False
    return conexao


def fechar_banco(conexao, cursor):
    """Fecha cursor e conexão com segurança."""
    if cursor:
        cursor.close()

    if conexao:
        conexao.close()


def tratar_erro_banco(err, contexto="operação"):
    """
    Registra o erro técnico completo no console do servidor
    e retorna uma mensagem amigável para o usuário final.
    """
    app.logger.exception("Erro de banco de dados em %s: %s", contexto, err)

    texto_erro = str(err)

    if "connection to server" in texto_erro or "could not connect" in texto_erro:
        mensagem = (
            "O servidor de dados está temporariamente indisponível. "
            "Verifique sua conexão e tente novamente."
        )
    elif "password authentication failed" in texto_erro:
        mensagem = (
            "Não foi possível conectar ao servidor de dados no momento. "
            "Tente novamente em instantes ou avise o suporte."
        )
    else:
        mensagem = (
            f"Ocorreu uma instabilidade ao realizar a {contexto}. "
            "Tente novamente em alguns minutos."
        )

    return jsonify({"erro": mensagem}), 500


# =========================================================
# FUNÇÕES AUXILIARES
# =========================================================

def login_required(fn):
    """Decorator para proteger rotas de API que exigem usuário logado."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if "usuario_id" not in session:
            return jsonify({
                "erro": "Faça login para continuar."
            }), 401
        return fn(*args, **kwargs)
    return wrapper


def obter_usuario_id():
    """Retorna o ID do usuário logado na sessão atual."""
    return session.get("usuario_id")


def json_safe(row):
    """Converte tipos não serializáveis (date, datetime, Decimal) para JSON."""
    if not isinstance(row, dict):
        return row

    resultado = {}
    for chave, valor in row.items():
        if hasattr(valor, "isoformat"):
            resultado[chave] = valor.isoformat()
        elif valor is not None and type(valor).__name__ == "Decimal":
            resultado[chave] = float(valor)
        else:
            resultado[chave] = valor

    return resultado


def formatar_moeda(valor):
    """Formata um número para moeda brasileira (R$ 0,00)."""
    try:
        v = float(valor or 0)
    except (TypeError, ValueError):
        v = 0.0
    return f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def formatar_data_br(valor):
    """Formata uma data/datetime para o padrão DD/MM/AAAA."""
    if not valor:
        return "—"
    if hasattr(valor, "strftime"):
        return valor.strftime("%d/%m/%Y")
    texto = str(valor)[:10]
    try:
        return date.fromisoformat(texto).strftime("%d/%m/%Y")
    except ValueError:
        return texto


def classificar_validade(data_validade_valor):
    """Classifica o status da validade do produto."""
    if not data_validade_valor:
        return "ok"
    try:
        dt = (
            data_validade_valor
            if isinstance(data_validade_valor, date) and not isinstance(data_validade_valor, datetime)
            else date.fromisoformat(str(data_validade_valor)[:10])
        )
    except ValueError:
        return "ok"

    dias = (dt - date.today()).days
    if dias < 0:
        return "vencidos"
    elif dias <= 7:
        return "critico"
    elif dias <= 30:
        return "atencao"
    return "ok"


# =========================================================
# USUÁRIO LOGADO
# =========================================================

@app.context_processor
def injetar_usuario():
    """Disponibiliza o status de login nos templates HTML."""
    return {
        "logado": "usuario_id" in session,
        "usuario_nome": session.get("usuario_nome")
    }


# =========================================================
# PÁGINAS E ARQUIVOS PWA
# =========================================================

@app.route("/")
def index():
    """Renderiza a página principal do Estoquit (redireciona para login se não autenticado)."""
    if "usuario_id" not in session:
        return redirect(url_for("login"))

    return render_template("index.html")


@app.route("/login", methods=["GET"])
def login():
    """Renderiza a página de login."""
    if "usuario_id" in session:
        return redirect(url_for("index"))

    return render_template("login.html")


@app.route("/manifest.webmanifest")
def manifest():
    return send_from_directory(
        ".",
        "manifest.webmanifest",
        mimetype="application/manifest+json"
    )


@app.route("/sw.js")
def service_worker():
    return send_from_directory(
        ".",
        "sw.js",
        mimetype="application/javascript"
    )


@app.route("/icon.svg")
def icon():
    return send_from_directory(
        ".",
        "icon.svg",
        mimetype="image/svg+xml"
    )


@app.route("/api/health")
def health():
    """Verifica se o servidor e o banco PostgreSQL (Supabase) estão acessíveis."""
    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        return jsonify({
            "status": "ok",
            "banco": "conectado"
        })

    except Error as err:
        return tratar_erro_banco(err, "verificação do sistema")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# BACKUP VISUAL (RELATÓRIO PARA O CLIENTE)
# =========================================================

@app.route("/backup/relatorio", methods=["GET"])
def backup_relatorio():
    """Gera o relatório visual de cópia de segurança para o cliente."""
    if "usuario_id" not in session:
        return redirect(url_for("login"))

    uid = obter_usuario_id()
    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            SELECT
                nome,
                codigo_barras,
                categoria,
                quantidade,
                data_validade,
                em_promocao,
                localizacao
            FROM produtos
            WHERE usuario_id = %s
            ORDER BY
                CASE WHEN data_validade IS NOT NULL AND data_validade < CURRENT_DATE THEN 0 ELSE 1 END,
                data_validade ASC NULLS LAST,
                nome ASC
            """,
            (uid,)
        )
        rows_prod = cursor.fetchall()

        cursor.execute(
            """
            SELECT
                nome,
                telefone,
                saldo_devedor
            FROM clientes_fiado
            WHERE usuario_id = %s
            ORDER BY saldo_devedor DESC, nome ASC
            """,
            (uid,)
        )
        clientes_fiado = [
            {
                "nome": r.get("nome") or "—",
                "telefone": r.get("telefone") or "—",
                "saldo": formatar_moeda(r.get("saldo_devedor")),
            }
            for r in cursor.fetchall()
        ]

        transacoes_fiado = []
        try:
            cursor.execute(
                """
                SELECT
                    t.tipo,
                    t.valor,
                    t.descricao,
                    t.criado_em
                FROM transacoes_fiado t
                INNER JOIN clientes_fiado c
                    ON c.id = t.cliente_id
                WHERE c.usuario_id = %s
                ORDER BY t.criado_em DESC
                LIMIT 50
                """,
                (uid,)
            )
            for r in cursor.fetchall():
                criado = r.get("criado_em")
                data_fmt = (
                    criado.strftime("%d/%m/%Y %H:%M")
                    if hasattr(criado, "strftime")
                    else (str(criado)[:16] if criado else "—")
                )
                transacoes_fiado.append({
                    "tipo": (r.get("tipo") or "Movimentação").capitalize(),
                    "valor": formatar_moeda(r.get("valor")),
                    "descricao": r.get("descricao") or "—",
                    "data": data_fmt,
                })
        except Error:
            conexao.rollback()

    except Error as err:
        return tratar_erro_banco(err, "geração da cópia de segurança")

    finally:
        fechar_banco(conexao, cursor)

    produtos = []
    total_itens = 0
    total_vencidos = 0
    total_promocao = 0

    for r in rows_prod:
        qtd = int(r.get("quantidade") or 0)
        cat_original = (r.get("categoria") or "Geral").strip()
        status = classificar_validade(r.get("data_validade"))

        if status == "vencidos" or cat_original.lower() == "vencidos":
            status = "vencidos"
            cat_exib = "Vencidos"
            total_vencidos += 1
        else:
            cat_exib = cat_original

        promo = bool(r.get("em_promocao"))
        if promo:
            total_promocao += 1

        total_itens += qtd

        produtos.append({
            "nome": r.get("nome") or "—",
            "codigo": r.get("codigo_barras") or "—",
            "categoria": cat_exib,
            "status": status,
            "quantidade": qtd,
            "localizacao": r.get("localizacao") or "—",
            "validade": formatar_data_br(r.get("data_validade")),
            "promocao": promo,
        })

    gerado_em = datetime.now().strftime("%d/%m/%Y às %H:%M")

    return render_template(
        "backup_relatorio.html",
        produtos=produtos,
        clientes_fiado=clientes_fiado,
        transacoes_fiado=transacoes_fiado,
        total_itens=total_itens,
        total_vencidos=total_vencidos,
        total_promocao=total_promocao,
        gerado_em=gerado_em,
    )


# =========================================================
# AUTENTICAÇÃO - STATUS DA SESSÃO
# =========================================================

@app.route("/api/auth/me", methods=["GET"])
def auth_me():
    """Retorna os dados do usuário logado, se houver sessão ativa."""
    uid = obter_usuario_id()

    if not uid:
        return jsonify({"autenticado": False})

    return jsonify({
        "autenticado": True,
        "usuario": {
            "id": uid,
            "nome": session.get("usuario_nome"),
            "email": session.get("usuario_email")
        }
    })


# =========================================================
# CADASTRO - PROCESSAMENTO
# =========================================================

@app.route("/api/auth/register", methods=["POST"])
def auth_register():
    """Cadastra uma nova conta de mercado com senha criptografada (protegido por chave de administrador)."""
    chave_admin = os.getenv("ADMIN_REGISTER_KEY")
    chave_enviada = request.headers.get("X-Admin-Key")

    if not chave_admin or chave_enviada != chave_admin:
        return jsonify({
            "erro": "Acesso não autorizado para cadastro."
        }), 403

    dados = request.get_json(silent=True) or {}

    nome = (dados.get("nome") or "").strip()
    email = (dados.get("email") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not nome or not email or len(senha) < 4:
        return jsonify({
            "erro": "Informe nome, e-mail e senha (mín. 4 caracteres)."
        }), 400

    senha_hash = generate_password_hash(senha)

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            INSERT INTO usuarios (nome, email, senha_hash)
            VALUES (%s, %s, %s)
            RETURNING id
            """,
            (nome, email, senha_hash)
        )

        uid = cursor.fetchone()["id"]
        conexao.commit()

        session.clear()
        session["usuario_id"] = uid
        session["usuario_nome"] = nome
        session["usuario_email"] = email

        return jsonify({
            "ok": True,
            "usuario": {
                "id": uid,
                "nome": nome,
                "email": email
            }
        }), 201

    except IntegrityError:
        if conexao:
            conexao.rollback()
        return jsonify({
            "erro": "Já existe uma conta cadastrada com este e-mail."
        }), 409

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "criação da conta")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# LOGIN E LOGOUT
# =========================================================

@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    """Autentica um usuário existente e cria a sessão."""
    dados = request.get_json(silent=True) or {}

    email = (dados.get("email") or dados.get("usuario") or "").strip().lower()
    senha = dados.get("senha") or ""

    if not email or not senha:
        return jsonify({
            "erro": "Informe usuário/e-mail e senha."
        }), 400

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            SELECT id, nome, email, senha_hash
            FROM usuarios
            WHERE LOWER(email) = %s OR LOWER(nome) = %s
            LIMIT 1
            """,
            (email, email)
        )

        usuario = cursor.fetchone()

        if not usuario or not check_password_hash(usuario["senha_hash"], senha):
            return jsonify({
                "erro": "Usuário ou senha inválidos."
            }), 401

        session.clear()
        session["usuario_id"] = usuario["id"]
        session["usuario_nome"] = usuario["nome"]
        session["usuario_email"] = usuario["email"]

        return jsonify({
            "ok": True,
            "usuario": {
                "id": usuario["id"],
                "nome": usuario["nome"],
                "email": usuario["email"]
            }
        })

    except Error as err:
        return tratar_erro_banco(err, "autenticação")

    finally:
        fechar_banco(conexao, cursor)


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    """Encerra a sessão atual."""
    session.clear()
    return jsonify({"ok": True})


@app.route("/logout", methods=["GET"])
def logout():
    """Encerra a sessão e redireciona para a tela de login."""
    session.clear()
    return redirect(url_for("login"))


# =========================================================
# PRODUTOS & ESTOQUE - LISTAR
# =========================================================

@app.route("/api/produtos", methods=["GET"])
@login_required
def listar_produtos():
    """Lista os produtos do usuário logado, ordenados pelo vencimento mais próximo."""
    uid = obter_usuario_id()

    categoria = request.args.get("categoria", "").strip()
    semaforo = request.args.get("semaforo", "").strip()
    busca = request.args.get("busca", "").strip()

    sql = """
        SELECT *
        FROM produtos
        WHERE usuario_id = %s
    """
    valores = [uid]

    if categoria and categoria != "Todas":
        if categoria.lower() == "vencidos":
            sql += " AND (LOWER(categoria) = 'vencidos' OR (data_validade IS NOT NULL AND data_validade < CURRENT_DATE))"
        else:
            sql += " AND categoria = %s"
            valores.append(categoria)

    if semaforo == "vencidos":
        sql += " AND (LOWER(categoria) = 'vencidos' OR (data_validade IS NOT NULL AND data_validade < CURRENT_DATE))"
    elif semaforo in ("vermelho", "amarelo", "verde"):
        sql += " AND status_semaforo = %s"
        valores.append(semaforo)

    if busca:
        sql += """
            AND (
                nome ILIKE %s
                OR localizacao ILIKE %s
                OR codigo_barras ILIKE %s
            )
        """
        termo = f"%{busca}%"
        valores.extend([termo, termo, termo])

    sql += " ORDER BY data_validade ASC, nome ASC"

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()
        cursor.execute(sql, tuple(valores))

        produtos = [json_safe(r) for r in cursor.fetchall()]
        return jsonify(produtos)

    except Error as err:
        return tratar_erro_banco(err, "consulta de produtos")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# PRODUTOS & ESTOQUE - CADASTRAR
# =========================================================

@app.route("/api/produtos", methods=["POST"])
@login_required
def criar_produto():
    """Cadastra um novo produto. A Trigger do PostgreSQL define a cor do semáforo."""
    uid = obter_usuario_id()
    d = request.get_json(silent=True) or {}

    nome = (d.get("nome") or "").strip()
    data_validade = d.get("data_validade")

    if not nome or not data_validade:
        return jsonify({
            "erro": "Nome e data de validade são obrigatórios."
        }), 400

    categoria = (d.get("categoria") or "Mercearia").strip()
    if classificar_validade(data_validade) == "vencidos":
        categoria = "vencidos"

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            INSERT INTO produtos
            (
                usuario_id,
                nome,
                codigo_barras,
                categoria,
                localizacao,
                data_validade,
                quantidade,
                quantidade_minima,
                em_promocao
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                uid,
                nome,
                (d.get("codigo_barras") or "").strip() or None,
                categoria,
                (d.get("localizacao") or "").strip() or None,
                data_validade,
                int(d.get("quantidade") or 0),
                int(d.get("quantidade_minima") or 5),
                bool(d.get("em_promocao", False))
            )
        )

        produto = cursor.fetchone()
        conexao.commit()

        return jsonify(json_safe(produto)), 201

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "cadastro do produto")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# PRODUTOS & ESTOQUE - ATUALIZAR E EXCLUIR
# =========================================================

@app.route("/api/produtos/<int:produto_id>", methods=["PUT"])
@login_required
def atualizar_produto(produto_id):
    """Atualiza um produto existente. Se a validade mudar, a Trigger recalcula o semáforo."""
    uid = obter_usuario_id()
    d = request.get_json(silent=True) or {}

    nova_categoria = d.get("categoria")
    nova_validade = d.get("data_validade")
    if nova_validade and classificar_validade(nova_validade) == "vencidos":
        nova_categoria = "vencidos"

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            UPDATE produtos
            SET
                nome = COALESCE(%s, nome),
                codigo_barras = COALESCE(%s, codigo_barras),
                categoria = COALESCE(%s, categoria),
                localizacao = COALESCE(%s, localizacao),
                data_validade = COALESCE(%s, data_validade),
                quantidade = COALESCE(%s, quantidade),
                quantidade_minima = COALESCE(%s, quantidade_minima),
                em_promocao = COALESCE(%s, em_promocao)
            WHERE id = %s AND usuario_id = %s
            RETURNING *
            """,
            (
                d.get("nome"),
                d.get("codigo_barras"),
                nova_categoria,
                d.get("localizacao"),
                nova_validade,
                d.get("quantidade"),
                d.get("quantidade_minima"),
                d.get("em_promocao"),
                produto_id,
                uid
            )
        )

        produto = cursor.fetchone()
        conexao.commit()

        if not produto:
            return jsonify({"erro": "Produto não encontrado."}), 404

        return jsonify(json_safe(produto))

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "atualização do produto")

    finally:
        fechar_banco(conexao, cursor)


@app.route("/api/produtos/<int:produto_id>", methods=["DELETE"])
@login_required
def excluir_produto(produto_id):
    """Remove um produto do estoque do usuário logado."""
    uid = obter_usuario_id()

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            DELETE FROM produtos
            WHERE id = %s AND usuario_id = %s
            """,
            (produto_id, uid)
        )

        removidos = cursor.rowcount
        conexao.commit()

        return jsonify({
            "ok": True,
            "removidos": removidos
        })

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "exclusão do produto")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# MOVIMENTAÇÕES DIÁRIAS (REPOSIÇÃO E PERDA/VENCIDO)
# =========================================================

@app.route("/api/movimentacoes", methods=["POST"])
@login_required
def registrar_movimentacao():
    """
    Registra uma 'reposicao' ou 'perda_vencido'.
    A Trigger trg_atualiza_estoque_movimentacao atualiza automaticamente
    a coluna quantidade na tabela produtos. O campo 'motivo' é opcional.
    """
    uid = obter_usuario_id()
    d = request.get_json(silent=True) or {}

    produto_id = d.get("produto_id")
    tipo = d.get("tipo")
    quantidade = int(d.get("quantidade") or 1)
    motivo = (d.get("motivo") or "").strip() or None
    data_movimento = d.get("data_movimento") or date.today().isoformat()

    if not produto_id or tipo not in ("reposicao", "perda_vencido") or quantidade <= 0:
        return jsonify({
            "erro": "Informe produto_id, tipo ('reposicao' ou 'perda_vencido') e quantidade > 0."
        }), 400

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            INSERT INTO movimentacoes_diarias
            (
                usuario_id,
                produto_id,
                tipo,
                quantidade,
                motivo,
                data_movimento
            )
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (
                uid,
                produto_id,
                tipo,
                quantidade,
                motivo,
                data_movimento
            )
        )

        mov_id = cursor.fetchone()["id"]
        conexao.commit()

        return jsonify({
            "ok": True,
            "id": mov_id
        }), 201

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "registro de movimentação")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# FIADO - CLIENTES (SEM 'apelido')
# =========================================================

@app.route("/api/fiado/clientes", methods=["GET"])
@login_required
def listar_clientes_fiado():
    """Lista os clientes do fiado do usuário logado."""
    uid = obter_usuario_id()

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            SELECT
                id,
                nome,
                telefone,
                limite_credito,
                saldo_devedor,
                criado_em
            FROM clientes_fiado
            WHERE usuario_id = %s
            ORDER BY saldo_devedor DESC, nome ASC
            """,
            (uid,)
        )

        return jsonify([json_safe(r) for r in cursor.fetchall()])

    except Error as err:
        return tratar_erro_banco(err, "consulta de clientes")

    finally:
        fechar_banco(conexao, cursor)


@app.route("/api/fiado/clientes", methods=["POST"])
@login_required
def criar_cliente_fiado():
    """Cadastra um novo cliente na lista de fiado (sem coluna apelido)."""
    uid = obter_usuario_id()
    d = request.get_json(silent=True) or {}

    nome = (d.get("nome") or "").strip()

    if not nome:
        return jsonify({
            "erro": "O nome do cliente é obrigatório."
        }), 400

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            INSERT INTO clientes_fiado
            (
                usuario_id,
                nome,
                telefone,
                limite_credito
            )
            VALUES (%s, %s, %s, %s)
            RETURNING id, nome, telefone, limite_credito, saldo_devedor, criado_em
            """,
            (
                uid,
                nome,
                (d.get("telefone") or "").strip() or None,
                float(d.get("limite_credito") or 0)
            )
        )

        cliente = cursor.fetchone()
        conexao.commit()

        return jsonify(json_safe(cliente)), 201

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "cadastro de cliente")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# FIADO - TRANSAÇÕES (COM SALDO AUTOMÁTICO)
# =========================================================

@app.route("/api/fiado/transacoes", methods=["POST"])
@login_required
def registrar_transacao_fiado():
    """Lança uma 'compra' ou 'pagamento'. A Trigger atualiza o saldo_devedor."""
    uid = obter_usuario_id()
    d = request.get_json(silent=True) or {}

    cliente_id = d.get("cliente_id")
    tipo = d.get("tipo")
    valor = float(d.get("valor") or 0)
    descricao = (d.get("descricao") or "").strip() or None

    if not cliente_id or tipo not in ("compra", "pagamento") or valor <= 0:
        return jsonify({
            "erro": "Informe cliente_id, tipo ('compra' ou 'pagamento') e valor > 0."
        }), 400

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            SELECT id
            FROM clientes_fiado
            WHERE id = %s AND usuario_id = %s
            """,
            (cliente_id, uid)
        )

        if not cursor.fetchone():
            return jsonify({"erro": "Cliente não encontrado."}), 404

        cursor.execute(
            """
            INSERT INTO transacoes_fiado
            (
                cliente_id,
                tipo,
                valor,
                descricao
            )
            VALUES (%s, %s, %s, %s)
            """,
            (cliente_id, tipo, valor, descricao)
        )

        conexao.commit()

        cursor.execute(
            """
            SELECT
                id,
                nome,
                telefone,
                limite_credito,
                saldo_devedor
            FROM clientes_fiado
            WHERE id = %s
            """,
            (cliente_id,)
        )

        return jsonify({
            "ok": True,
            "cliente": json_safe(cursor.fetchone())
        }), 201

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "lançamento no fiado")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# RELATÓRIO DIÁRIO (SELECT sp_gerar_relatorio_diario)
# =========================================================

@app.route("/api/relatorios/gerar", methods=["POST"])
@login_required
def gerar_relatorio_diario():
    """Acionado pelo botão 'Gerar Relatório de Hoje' no fechamento da loja."""
    uid = obter_usuario_id()
    hoje = date.today().isoformat()

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute("SELECT sp_gerar_relatorio_diario(%s, %s)", (uid, hoje))
        conexao.commit()

        cursor.execute(
            """
            SELECT *
            FROM relatorios_diarios
            WHERE usuario_id = %s
            AND data_relatorio = %s
            """,
            (uid, hoje)
        )
        linha = cursor.fetchone()
        resultado = json_safe(linha) if linha else None

        cursor.execute(
            """
            SELECT
                p.nome,
                m.quantidade,
                m.motivo,
                m.data_movimento
            FROM movimentacoes_diarias m
            INNER JOIN produtos p
                ON p.id = m.produto_id
            WHERE m.usuario_id = %s
            AND m.tipo = 'perda_vencido'
            AND m.data_movimento = CURRENT_DATE
            ORDER BY m.criado_em DESC
            """,
            (uid,)
        )

        perdas_detalhe = [json_safe(r) for r in cursor.fetchall()]

        return jsonify({
            "ok": True,
            "relatorio": resultado,
            "perdas_detalhe": perdas_detalhe
        })

    except Error as err:
        if conexao:
            conexao.rollback()
        return tratar_erro_banco(err, "geração do relatório")

    finally:
        fechar_banco(conexao, cursor)


@app.route("/api/relatorios", methods=["GET"])
@login_required
def consultar_relatorio_por_data():
    """Consulta o relatório salvo de uma data específica (?data=YYYY-MM-DD)."""
    uid = obter_usuario_id()
    data_str = request.args.get("data") or date.today().isoformat()

    conexao = None
    cursor = None

    try:
        conexao = conectar_banco()
        cursor = conexao.cursor()

        cursor.execute(
            """
            SELECT *
            FROM relatorios_diarios
            WHERE usuario_id = %s
            AND data_relatorio = %s
            """,
            (uid, data_str)
        )

        relatorio = cursor.fetchone()

        cursor.execute(
            """
            SELECT
                p.nome,
                m.quantidade,
                m.motivo,
                m.data_movimento
            FROM movimentacoes_diarias m
            INNER JOIN produtos p
                ON p.id = m.produto_id
            WHERE m.usuario_id = %s
            AND m.tipo = 'perda_vencido'
            AND m.data_movimento = %s
            ORDER BY m.criado_em DESC
            """,
            (uid, data_str)
        )

        perdas_detalhe = [json_safe(r) for r in cursor.fetchall()]

        return jsonify({
            "data": data_str,
            "relatorio": json_safe(relatorio) if relatorio else None,
            "perdas_detalhe": perdas_detalhe
        })

    except Error as err:
        return tratar_erro_banco(err, "consulta do relatório")

    finally:
        fechar_banco(conexao, cursor)


# =========================================================
# EXECUÇÃO LOCAL
# =========================================================

if __name__ == "__main__":

    app.run(debug=True, use_reloader=False, host="0.0.0.0", port=int(os.getenv("PORT", 5000)))