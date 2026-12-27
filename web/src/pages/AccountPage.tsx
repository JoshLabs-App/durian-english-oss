import { ArrowLeft, Cloud, LogOut, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ChunkyButton } from '../components/ChunkyButton';

export function AccountPage() {
  const navigate = useNavigate();
  const {
    user,
    loading,
    signingIn,
    syncState,
    sendEmailOtp,
    pollEmailLink,
    verifyEmailOtp,
    signOut,
    deleteAccount,
    syncNow,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [link, setLink] = useState<{ pendingId: string; pick: number } | null>(null);

  // 邮件里点「确认登录」并点对数字后，这里每 2 秒问一次，确认了自动登进
  useEffect(() => {
    if (!link || !codeSent) return;
    let stopped = false;
    const timer = setInterval(() => {
      void pollEmailLink(link.pendingId).then((r) => {
        if (stopped || r === 'pending') return;
        stopped = true;
        clearInterval(timer);
        setLink(null);
        if (r === 'expired') setMessage('确认链接已失效，请输入验证码或重发');
      });
    }, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [link, codeSent, pollEmailLink]);

  const handleSendCode = async () => {
    setMessage(null);
    const res = await sendEmailOtp(email);
    if (res.ok) {
      setCodeSent(true);
      setLink(res.pendingId && res.pick ? { pendingId: res.pendingId, pick: res.pick } : null);
      setMessage(`登录邮件已发到 ${email.trim()}`);
    } else {
      setMessage(res.reason || '发送失败，请检查邮箱格式');
    }
  };

  const handleVerifyCode = async () => {
    setMessage(null);
    const res = await verifyEmailOtp(email, code);
    if (!res.ok) setMessage(res.reason || '验证码错误或已过期');
  };

  const handleDelete = async () => {
    const res = await deleteAccount();
    if (!res.ok) setMessage(res.reason || '删除失败');
    else setConfirmDelete(false);
  };

  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 首页
        </button>
        <strong>账号与云同步</strong>
        <span />
      </header>

      {loading ? (
        <p className="muted-text">加载中…</p>
      ) : user ? (
        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Cloud size={22} />
            <div>
              <div style={{ fontWeight: 800 }}>{user.email}</div>
              <div className="muted-text">
                云同步状态：{syncState === 'syncing' ? '同步中…' : syncState === 'done' ? '已同步到云端' : syncState === 'error' ? '同步异常' : '就绪'}
              </div>
            </div>
          </div>

          <ChunkyButton variant="green" onClick={() => void syncNow()}>
            <RefreshCw size={18} /> 立即同步进度与生词本
          </ChunkyButton>

          <ChunkyButton variant="cream" onClick={() => void signOut()}>
            <LogOut size={18} /> 退出登录
          </ChunkyButton>

          {!confirmDelete ? (
            <button
              type="button"
              className="danger-text"
              style={{ fontSize: 14, fontWeight: 700, marginTop: 8 }}
              onClick={() => setConfirmDelete(true)}
            >
              删除账号与云端数据
            </button>
          ) : (
            <div className="card" style={{ padding: 12 }}>
              <p style={{ margin: '0 0 10px', fontSize: 14 }}>
                删除后将永久清空你在云端的账号、进度与生词本，且无法恢复。确定删除吗？
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="icon-btn" onClick={() => setConfirmDelete(false)}>
                  取消
                </button>
                <button type="button" className="icon-btn danger-text" onClick={() => void handleDelete()}>
                  <Trash2 size={14} /> 确认永久删除
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p className="muted-text" style={{ margin: 0 }}>
            登录为可选项。不登录也可完整离线学习；用邮箱登录（不用设密码，在邮件里点确认就能登录）后，自动在多台设备间同步课程进度与生词本（录音仅存本机，不上传）。
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <input
              type="email"
              className="input-field"
              placeholder="输入邮箱地址"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {codeSent ? (
              <>
                {link ? (
                  <div style={{ textAlign: 'center', padding: '4px 0' }}>
                    <div style={{ fontSize: 56, fontWeight: 800, lineHeight: 1.1 }} data-testid="email-link-pick">
                      {link.pick}
                    </div>
                    <p className="muted-text" style={{ margin: '6px 0 0' }}>
                      在邮件里点「确认登录」，再点这个数字
                    </p>
                  </div>
                ) : null}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  className="input-field"
                  placeholder="或者输入邮件里的 6 位验证码"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
                <ChunkyButton variant="yellow" disabled={signingIn !== null || !code.trim()} onClick={() => void handleVerifyCode()}>
                  验证并登录
                </ChunkyButton>
              </>
            ) : (
              <ChunkyButton variant="yellow" disabled={signingIn !== null || !email.trim()} onClick={() => void handleSendCode()}>
                发送登录邮件
              </ChunkyButton>
            )}
          </div>

          {message ? <p style={{ margin: 0, fontSize: 14 }}>{message}</p> : null}
        </section>
      )}
    </div>
  );
}
