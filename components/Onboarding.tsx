import React from 'react';

interface OnboardingProps {
  onComplete: () => void;
  isDarkMode?: boolean;
}

const Onboarding: React.FC<OnboardingProps> = ({ onComplete, isDarkMode }) => {
  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-between p-8 pb-safe animate-fade-in ${
        isDarkMode ? 'bg-[#090D16] text-white' : 'bg-white text-slate-900'
      }`}
    >
      <div className="flex-1 flex flex-col items-center justify-center w-full max-w-sm mx-auto">
        <h1 className="text-4xl font-bold mb-10 text-center tracking-tight leading-tight">
          欢迎使用
          <br />
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-blue-500 to-indigo-600">
            取件助手
          </span>
        </h1>

        <div className="w-full space-y-7">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center flex-shrink-0">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="w-6 h-6"
              >
                <path d="M5.625 1.5c-1.036 0-1.875.84-1.875 1.875v17.25c0 1.035.84 1.875 1.875 1.875h12.75c1.035 0 1.875-.84 1.875-1.875V12.75A3.75 3.75 0 0016.5 9h-1.875a1.875 1.875 0 01-1.875-1.875V5.25A3.75 3.75 0 009 1.5H5.625z" />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-semibold mb-1">智能识别</h3>
              <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                粘贴短信、读取手机短信，或无需相册权限主动导入/分享截图离线识别，核对修改后再入库。
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="w-6 h-6"
              >
                <path
                  fillRule="evenodd"
                  d="M2.25 12c0-5.385 4.365-9.75 9.75-9.75s9.75 4.365 9.75 9.75-4.365 9.75-9.75 9.75S2.25 17.385 2.25 12zm13.36-1.814a.75.75 0 10-1.22-.872l-3.236 4.53L9.53 12.22a.75.75 0 00-1.06 1.06l2.25 2.25a.75.75 0 001.14-.094l3.75-5.25z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-semibold mb-1">清晰直观</h3>
              <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                快递品牌标识一目了然，点击取件码即可复制，支持随时编辑和查看原短信。
              </p>
            </div>
          </div>

          <div className="flex items-start gap-4">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center flex-shrink-0">
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="w-6 h-6"
              >
                <path
                  fillRule="evenodd"
                  d="M12 1.5a5.25 5.25 0 00-5.25 5.25v3a3 3 0 00-3 3v6.75a3 3 0 003 3h10.5a3 3 0 003-3v-6.75a3 3 0 00-3-3v-3c0-2.9-2.35-5.25-5.25-5.25zm3.75 8.25v-3a3.75 3.75 0 10-7.5 0v3h7.5z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-semibold mb-1">隐私本地化</h3>
              <p className="text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                所有识别与数据存储均在设备本地离线完成，不上传任何服务器。
              </p>
            </div>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onComplete}
        className="w-full max-w-sm bg-blue-600 hover:bg-blue-500 text-white text-base font-semibold py-3.5 rounded-2xl active-scale shadow-lg shadow-blue-500/25"
      >
        开始使用
      </button>
    </div>
  );
};

export default Onboarding;
