import { ArrowLeft, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getNativeVersion, getShellKind, invokeNative, isNativeShell } from '../bridge/native';
import { BUILT_AT, LESSON_COUNT } from '../content/audioTiming';

export function AboutPage() {
  const navigate = useNavigate();
  const [updateInfo, setUpdateInfo] = useState<string | null>(null);

  const handleCheck = async () => {
    if (isNativeShell()) {
      const info = await invokeNative<{ bundleId: string; nativeVersion: string }>('system.checkUpdate').catch(() => null);
      setUpdateInfo(info ? `当前内核 ${info.bundleId} · 壳版本 v${info.nativeVersion}` : '已触发后台巡检');
    } else {
      setUpdateInfo(`Web 内核已就绪 · 构建于 ${BUILT_AT}`);
    }
  };

  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 首页
        </button>
        <strong>关于榴莲英语</strong>
        <span />
      </header>

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h2 style={{ margin: 0 }}>不是 1967 年的英国，是今天的美国</h2>
        <p style={{ margin: 0 }}>
          榴莲英语收录 {LESSON_COUNT} 课美国真实生活与职场场景对话，按 CEFR A1–C1 四阶编排。无打卡、无哄人式奖励，用句级音频、随身听三遍、跟读录音和语境生词本帮你扎扎实实听懂。
        </p>
        <p className="muted-text" style={{ margin: 0 }}>
          运行环境：{getShellKind()}
          {getNativeVersion() ? ` v${getNativeVersion()}` : ''} · 内核构建 {BUILT_AT}
        </p>
        <p className="muted-text" style={{ margin: 0 }}>
          联系开发者：support@example.com
        </p>
        <div style={{ marginTop: 6 }}>
          <button type="button" className="icon-btn" onClick={() => void handleCheck()}>
            <RefreshCw size={15} /> 检查内容与内核更新
          </button>
          {updateInfo ? <p className="muted-text" style={{ marginTop: 8 }}>{updateInfo}</p> : null}
        </div>
      </section>
    </div>
  );
}

export function PrivacyPage() {
  const navigate = useNavigate();
  return (
    <div className="page-wrap no-bottom-dock">
      <header className="top-bar">
        <button type="button" className="icon-btn" onClick={() => navigate('/')}>
          <ArrowLeft size={16} /> 首页
        </button>
        <strong>隐私政策</strong>
        <span />
      </header>

      <section className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 15 }}>
        <p style={{ margin: 0 }}>
          <strong>1. 可选登录：</strong>你可以不登录直接使用全部课程与随身听。登录仅用于跨设备同步学习进度与生词本。
        </p>
        <p style={{ margin: 0 }}>
          <strong>2. 数据存储：</strong>登录账号的邮箱、学习进度与生词本托管于 Cloudflare D1 云数据库，不用于广告追踪，不向第三方出售。
        </p>
        <p style={{ margin: 0 }}>
          <strong>3. 录音仅存本机：</strong>你在跟读模式下录制的声音只保存在你自己的设备本地目录，绝不会上传到任何服务器。
        </p>
        <p style={{ margin: 0 }}>
          <strong>4. 随时删除：</strong>你可以在「账号与云同步」页面一键永久删除账号及所有云端同步数据。
        </p>
      </section>
    </div>
  );
}
