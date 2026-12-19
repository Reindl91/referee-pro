# Synthetic data ONLY. Requires the disposable, networkless containers from start.sh.
import subprocess as sp, json, base64, os, sys, hashlib, hmac, time, secrets, uuid, traceback, re
from pathlib import Path as P


def run(args, data=b""):
    p = sp.run(["docker"] + args, input=data, capture_output=True, timeout=60)
    if p.returncode:
        print(
            "exec error",
            p.returncode,
            re.findall(
                r"(?:ERROR|FATAL): +([A-Za-z0-9 _]+)", p.stderr.decode(errors="ignore")
            )[:1],
        )
        raise RuntimeError()
    return p.stdout


def sql(db, q):
    return (
        run(
            [
                "exec",
                "-i",
                "rp18checkpg",
                "psql",
                "-XAtq",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                "postgres",
                "-d",
                db,
            ],
            q.encode(),
        )
        .decode()
        .strip()
    )


def enc(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def issue(sec, role):
    data = (
        enc(b'{"alg":"HS256","typ":"JWT"}')
        + "."
        + enc(
            json.dumps(
                {
                    "role": role,
                    "iss": "supabase",
                    "iat": int(time.time()),
                    "exp": int(time.time()) + 3800,
                }
            ).encode()
        )
    )
    return (
        data + "." + enc(hmac.new(sec.encode(), data.encode(), hashlib.sha256).digest())
    )


keys = {d: secrets.token_hex(35) for d in ["src", "dst"]}
svc = {d: issue(k, "service_role") for d, k in keys.items()}
anon = {d: issue(k, "anon") for d, k in keys.items()}
procs = {}


def launch(name, container, cmd, env):
    script = (
        "".join("export " + k + "=" + v + "\n" for k, v in env.items())
        + "exec "
        + cmd
        + "\n"
    )
    proc = sp.Popen(
        ["docker", "exec", "-i", container, "sh"],
        stdin=sp.PIPE,
        stdout=sp.DEVNULL,
        stderr=sp.DEVNULL,
    )
    proc.stdin.write(script.encode())
    proc.stdin.close()
    procs[name] = proc


def auth(d, i):
    launch(
        "auth" + d,
        "rp18checkauth",
        "auth",
        dict(
            GOTRUE_API_HOST="127.0.0.1",
            GOTRUE_API_PORT=str(9700 + i),
            API_EXTERNAL_URL="http://127.0.0.1:" + str(9700 + i),
            GOTRUE_SITE_URL="http://127.0.0.1",
            GOTRUE_DB_DRIVER="postgres",
            GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin@127.0.0.1:5432/"
            + d
            + "?sslmode=disable",
            GOTRUE_JWT_ADMIN_ROLES="service_role",
            GOTRUE_JWT_AUD="authenticated",
            GOTRUE_JWT_DEFAULT_GROUP_NAME="authenticated",
            GOTRUE_JWT_SECRET=keys[d],
            GOTRUE_DISABLE_SIGNUP="true",
            GOTRUE_EXTERNAL_EMAIL_ENABLED="true",
            GOTRUE_LOG_LEVEL="error",
        ),
    )


def storage(d, i):
    launch(
        "storage" + d,
        "rp18checkstore",
        "node dist/start/server.js",
        dict(
            SERVER_HOST="127.0.0.1",
            SERVER_PORT=str(5300 + i),
            ANON_KEY=anon[d],
            SERVICE_KEY=svc[d],
            AUTH_JWT_SECRET=keys[d],
            DATABASE_URL="postgres://supabase_storage_admin@127.0.0.1:5432/" + d,
            STORAGE_PUBLIC_URL="http://127.0.0.1:" + str(5300 + i),
            FILE_SIZE_LIMIT="52428800",
            STORAGE_BACKEND="file",
            GLOBAL_S3_BUCKET="rp" + d,
            FILE_STORAGE_BACKEND_PATH="/var/lib/storage/" + d,
            TENANT_ID="rp" + d,
            REGION="local",
            ENABLE_IMAGE_TRANSFORMATION="false",
            LOG_LEVEL="error",
        ),
    )


if not __debug__:
    raise RuntimeError("Assertions required")
os.chdir(P(__file__).parent)
assert (
    run(["inspect", "--format", "{{.HostConfig.NetworkMode}}", "rp18checkpg"]).strip()
    == b"none"
)
sql("postgres", P("init.sql").read_text())
for d in keys:
    sql(d, P("base.sql").read_text())
for i, d in enumerate(keys):
    auth(d, i)
time.sleep(4)
for i, d in enumerate(keys):
    storage(d, i)
time.sleep(6)
launch(
    "secondrest",
    "rp18checkauth",
    "/tmp/postgrest",
    dict(
        PGRST_DB_URI="postgres://authenticator@127.0.0.1:5432/dst",
        PGRST_DB_ANON_ROLE="anon",
        PGRST_SERVER_PORT="5701",
        PGRST_SERVER_HOST="127.0.0.1",
        PGRST_JWT_SECRET=keys["dst"],
        PGRST_LOG_LEVEL="error",
    ),
)
bridge = """let s='';process.stdin.on('data',x=>s+=x).on('end',async()=>{try{let [p,q,m,h,b]=JSON.parse(s);let res=await fetch('http://127.0.0.1:'+p+q,{method:m,headers:h,body:b===null?undefined:Buffer.from(b,'base64'),redirect:'error',signal:AbortSignal.timeout(8000)}); console.log(JSON.stringify([res.status,Buffer.from(await res.arrayBuffer()).toString('base64')]))}catch(e){console.log('[0,""]')}});"""


def call(d, kind, path, t=None, obj=None, method=None, expect=None):
    port = {"auth": 9700, "store": 5300, "rest": 5701}[kind] + int(
        d == "dst" and kind != "rest"
    )
    head = {"Authorization": "Bearer " + t} if t else {}
    raw = type(obj) == bytes
    if obj is not None:
        head["Content-Type"] = "application/pdf" if raw else "application/json"
    b = (
        base64.b64encode(obj if raw else json.dumps(obj).encode()).decode()
        if obj is not None
        else None
    )
    params = [port, path, method or ("POST" if b is not None else "GET"), head, b]
    status, resp = json.loads(
        run(
            ["exec", "-i", "rp18checkstore", "node", "-e", bridge],
            json.dumps(params).encode(),
        )
    )
    data = base64.b64decode(resp)
    if expect and status not in expect:
        print(
            "Unexpected",
            d,
            kind,
            path.split("/")[1],
            status,
            re.findall(
                r"(?:[A-Z_]{4,}|invalid|missing|forbidden|disabled|already|exists|permission denied|not allowed|not found|[0-9]{5})",
                data[:550].decode(errors="ignore"),
            )[:10],
        )
        raise ValueError()
    return status, data


def api(*args, **kwargs):
    s, r = call(*args, **kwargs, expect=[200, 201, 204])
    return json.loads(r) if r else None


for d in keys:
    for attempt in range(50):
        if (
            call(d, "auth", "/health")[0] == 200
            and call(d, "store", "/status")[0] == 200
        ):
            break
        time.sleep(1)
    else:
        raise RuntimeError(
            "Service not ready: "
            + str([k for k, p in procs.items() if p.poll() != None])
        )
for d in keys:
    assert api(d, "auth", "/settings")["disable_signup"] is True
    assert api(
        d,
        "store",
        "/bucket",
        svc[d],
        {
            "id": "rp-documents",
            "name": "rp-documents",
            "public": False,
            "file_size_limit": 52428800,
            "allowed_mime_types": [
                "application/pdf",
                "application/json",
                "application/octet-stream",
                "image/jpeg",
                "image/png",
                "image/gif",
                "image/webp",
                "image/heic",
                "image/heif",
                "image/avif",
                "image/bmp",
                "image/tiff",
            ],
        },
    )
    sql(d, P("legacy.sql").read_text())
print("both closed and private")
people = {}


def create(d, label, origin=None):
    email = "demo-" + label + "@example.invalid"
    pw = secrets.token_urlsafe(27)
    payload = dict(email=email, email_confirm=True)
    if origin:
        originid = people[origin, label]["id"]
        pw = people[origin, label]["pw"]
        h = sql(
            origin,
            "select encrypted_password from auth.users where id='" + originid + "'",
        )
        assert h.startswith("$2")
        payload.update(id=originid, password_hash=h)
    else:
        payload.update(password=pw)
    user = api(d, "auth", "/admin/users", svc[d], payload)
    assert user["email_confirmed_at"]
    uid = str(uuid.UUID(user["id"]))
    assert sql(d, "select status from rp_users where id='" + uid + "'") == "blocked"
    if origin:
        assert (
            uid == originid
            and sql(
                d, "select encrypted_password from auth.users where id='" + uid + "'"
            )
            == h
        )
    people[d, label] = dict(id=uid, pw=pw, email=email)


def login(d, label):
    u = people[d, label]
    tok = api(
        d,
        "auth",
        "/token?grant_type=password",
        None,
        dict(email=u["email"], password=u["pw"]),
    )
    assert tok["user"]["id"] == u["id"] and tok["user"]["email_confirmed_at"]
    u["token"] = tok["access_token"]


def client(d, label):
    return people[d, label]["token"]


def uid(d, label):
    return people[d, label]["id"]


create("dst", "admin")
for label in ["open", "locked"]:
    create("src", label)
    login("src", label)
    create("dst", label, "src")
    login("dst", label)
print("Two real hash transfers and password logins OK")
migrations = sorted(P("../../supabase/migrations").glob("*.sql"))
for d in keys:
    if d == "dst":
        sql(
            d,
            "update public.rp_users set role='admin',status='active' where id='"
            + uid(d, "admin")
            + "'",
        )
    else:
        sql(d, "update public.rp_users set status='active'")
    for file in migrations:
        print(d, file.name[:12])
        sql(d, file.read_text())
    sql(
        d,
        "update rp17_private.beta_settings set operator_ready=true; notify pgrst,'reload schema'",
    )
    assert sql(d, "select registration from rp17_private.beta_settings") == "closed"
login("dst", "admin")
time.sleep(1)


def rpc(who, name, args={}, ok=True):
    path = "/rpc/rp17_" + name
    if ok:
        return api("dst", "rest", path, client("dst", who), args)
    return call("dst", "rest", path, client("dst", who), args, expect=[401, 403])[0]


docs = {}


def path(u, d):
    return (
        "/object/rp-documents/"
        + uid(d, u)
        + "/v17/"
        + hashlib.sha256(docs[u]).hexdigest()
    )


for label in ["open", "locked"]:
    docs[label] = b"%PDF-1.4\n% Test " + label.encode() + b"\n%%EOF"
    api("src", "store", path(label, "src"), client("src", label), docs[label])
    s, r = call("src", "store", path(label, "src"), client("src", label))
    assert s == 200 and r == docs[label]
    print("source upload", label, s)
print(
    "owner",
    sql(
        "src",
        "select count(*) from storage.objects where owner::text=owner_id and owner_id=split_part(name,'/',1)",
    ),
)


def setstatus(who, label, mode, ok=True):
    return rpc(
        who,
        "beta_user",
        dict(
            p_user=uid("dst", label),
            p_role="beta",
            p_status=mode,
            p_permissions={},
            p_limit=None,
            p_interval=None,
        ),
        ok,
    )


assert setstatus("admin", "open", "active")
assert setstatus("admin", "locked", "blocked")

# Import using the owner, never an unscoped service role upload.
for label in ["open", "locked"]:
    route = path(label, "dst")
    assert route == path(label, "src")
    status, content = call("src", "store", route, client("src", label))
    assert status == 200 and hashlib.sha256(content).hexdigest() == route.split("/")[-1]
    if label == "open":
        api("dst", "store", route, client("dst", label), content)


def locked_account():
    assert (
        sql(
            "dst",
            "select status from public.rp_users where id='"
            + uid("dst", "locked")
            + "'",
        )
        == "blocked"
    )


locked_account()
# Only the disposable project has this separate, path-limited import role.
owner = uid("dst", "locked")
filedata = content
newname = owner + "/v17/" + hashlib.sha256(filedata).hexdigest()
sql(
    "dst",
    """create role rp_test_import nologin noinherit;
grant rp_test_import to supabase_storage_admin;
grant usage on schema storage,auth to rp_test_import;
grant select,insert on storage.objects to rp_test_import;
create policy rp_fixture_import on storage.objects for insert to rp_test_import
with check (bucket_id='rp-documents' and name='"""
    + newname
    + """' and auth.uid()::text='"""
    + owner
    + """');
create policy rp_fixture_verify on storage.objects for select to rp_test_import using (bucket_id='rp-documents' and name='"""
    + newname
    + """' and auth.uid()::text='"""
    + owner
    + """');""",
)


def limited():
    claims = dict(
        sub=owner,
        role="rp_test_import",
        iat=int(time.time()),
        exp=int(time.time()) + 60,
    )
    data = enc(b'{"alg":"HS256","typ":"JWT"}') + "." + enc(json.dumps(claims).encode())
    return (
        data
        + "."
        + enc(hmac.new(keys["dst"].encode(), data.encode(), hashlib.sha256).digest())
    )


def exact_upload():
    locked_account()
    route = "/object/rp-documents/" + newname
    assert call("dst", "store", route + "1", limited(), filedata)[0] in [400, 401, 403]
    api("dst", "store", route, limited(), filedata)
    assert (
        sql(
            "dst",
            "select count(*) from storage.objects where name='"
            + newname
            + "' and owner_id=split_part(name,'/',1) and owner::text=owner_id",
        )
        == "1"
    )
    assert call("dst", "store", route, limited())[1] == filedata
    assert call("dst", "store", route, client("dst", "locked"))[0] in [400, 403, 404]
    locked_account()
    print(
        "single-file isolated upload, owner, hash, byte read, off-path denial, active lock verified"
    )


exact_upload()
saved = limited()
sql(
    "dst",
    """drop policy rp_fixture_import on storage.objects; drop policy rp_fixture_verify on storage.objects; revoke select,insert on storage.objects from rp_test_import; revoke usage on schema storage,auth from rp_test_import;revoke rp_test_import from supabase_storage_admin;drop role rp_test_import;""",
)
assert call("dst", "store", "/object/rp-documents/" + newname, saved)[0] != 200


def readcheck(who, label, ok):
    s, r = call("dst", "store", path(label, "dst"), client("dst", who))
    if ok:
        assert s == 200 and r == docs[label]
    else:
        assert s in (400, 401, 403, 404) and r != docs[label]
    return s


print(
    "storage",
    readcheck("open", "open", True),
    readcheck("open", "locked", False),
    readcheck("locked", "locked", False),
    readcheck("admin", "locked", False),
)
assert call(
    "dst", "store", path("locked", "dst"), client("dst", "locked"), docs["locked"]
)[0] not in [200, 201]
print(
    "authorization checks",
    setstatus("open", "locked", "active", False),
    setstatus("locked", "locked", "active", False),
)
snap = {}
for label in ["open", "locked"]:
    digest = hashlib.sha256(docs[label]).hexdigest()
    ws = {
        "db": {
            "profile": {"name": "synthetic"},
            "games": [{"id": "one", "documents15": [{"id": "test"}]}],
        },
        "files": {
            "game15:test": {
                "hash": digest,
                "size": len(docs[label]),
                "type": "application/pdf",
            }
        },
    }
    snap[label] = ws
    for db in ["src", "dst"]:
        sql(
            db,
            "insert into rp17_private.workspaces(user_id,revision,snapshot) values ('"
            + uid(db, label)
            + "',1,'"
            + json.dumps(ws)
            + "'::jsonb)",
        )
assert rpc("open", "pull")["snapshot"] == snap["open"]
assert rpc("locked", "pull", ok=False) == 403
assert (
    rpc("locked", "push", dict(p_revision=1, p_snapshot=snap["locked"]), False) == 403
)

assert call("dst", "auth", "/user", client("src", "locked"))[0] in (401, 403)
assert call("dst", "store", path("open", "dst"), anon["dst"])[0] in (400, 401, 403, 404)
assert (
    sql(
        "dst",
        "select count(*) from storage.objects where owner::text=owner_id and owner_id=split_part(name,'/',1)",
    )
    == "2"
)
assert api("dst", "auth", "/settings")["disable_signup"]
assert sql("dst", "select registration from rp17_private.beta_settings") == "closed"
assert sql("dst", "select count(*) from pg_roles where rolname='rp_test_import'") == "0"
assert setstatus("admin", "locked", "active")
assert (
    readcheck("locked", "locked", True) == 200
    and rpc("locked", "pull")["snapshot"] == snap["locked"]
)
assert setstatus("admin", "locked", "blocked")
locked_account()
assert (
    readcheck("locked", "locked", False) != 200
    and rpc("locked", "pull", ok=False) == 403
)
print(
    "PASS: password continuity, role boundaries, workspace, owner mapping, revocation, signup closed"
)
for role in ("anon", "authenticated"):
    for fn in ("rp_save_record(uuid)", "rp17_beta_activity(text,text)"):
        assert (
            sql(
                "dst",
                f"select has_function_privilege('{role}','public.{fn}','execute')",
            )
            == "f"
        )
# Restore into an empty database from a native dump in RAM. No production connections.
dump = run(["exec", "rp18checkpg", "pg_dump", "-U", "postgres", "-Fc", "dst"])
sql("postgres", "create database restored")
run(
    [
        "exec",
        "-i",
        "rp18checkpg",
        "pg_restore",
        "-U",
        "postgres",
        "--exit-on-error",
        "-d",
        "restored",
    ],
    dump,
)
for table in [
    "auth.users",
    "auth.identities",
    "public.rp_users",
    "rp17_private.workspaces",
    "storage.objects",
]:
    q = (
        "select md5(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text)) from "
        + table
        + " t"
    )
    assert sql("restored", q) == sql("dst", q) != ""
assert (
    sql(
        "restored",
        "select status from public.rp_users where id='" + uid("dst", "locked") + "'",
    )
    == "blocked"
)
print(
    "PASS: legacy privileges, native restore, Auth, identity, status, workspace and Storage metadata"
)
