export const HOOK_PACKS = {
  network_capture_r0capture_style: {
    id: "network_capture_r0capture_style",
    title: "通用网络抓包 Hook（r0capture 风格）",
    sourceRefs: [
      "https://github.com/r0ysue/r0capture/blob/master/script.js",
      "https://github.com/r0ysue/r0capture/blob/master/README.md"
    ],
    keywords: ["抓包", "网络", "http", "https", "ssl", "tls", "pinning", "证书", "network"],
    hooks: [
      {
        className: "java.net.SocketOutputStream",
        methodName: "socketWrite0",
        parameterSign: "Ljava/io/FileDescriptor;[BII",
        description: "记录明文 HTTP 发送数据（r0capture 同类入口）",
        intercept: false,
        printLog: true
      },
      {
        className: "java.net.SocketInputStream",
        methodName: "socketRead0",
        parameterSign: "Ljava/io/FileDescriptor;[BIII",
        description: "记录明文 HTTP 接收数据（r0capture 同类入口）",
        intercept: false,
        printLog: true
      },
      {
        className: "com.android.org.conscrypt.ConscryptFileDescriptorSocket$SSLOutputStream",
        methodName: "write",
        parameterSign: "[BII",
        description: "定位 HTTPS 写入调用栈（Android 9+ 常见）",
        intercept: false,
        printLog: true
      },
      {
        className: "com.android.org.conscrypt.ConscryptFileDescriptorSocket$SSLInputStream",
        methodName: "read",
        parameterSign: "[BII",
        description: "定位 HTTPS 读取调用栈（Android 9+ 常见）",
        intercept: false,
        printLog: true
      },
      {
        className: "com.android.org.conscrypt.OpenSSLSocketImpl$SSLOutputStream",
        methodName: "write",
        parameterSign: "[BII",
        description: "兼容 Android 8 及以下的 HTTPS 写入入口",
        intercept: false,
        printLog: true
      },
      {
        className: "com.android.org.conscrypt.OpenSSLSocketImpl$SSLInputStream",
        methodName: "read",
        parameterSign: "[BII",
        description: "兼容 Android 8 及以下的 HTTPS 读取入口",
        intercept: false,
        printLog: true
      }
    ]
  }
};
