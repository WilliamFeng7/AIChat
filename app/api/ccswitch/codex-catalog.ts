/**
 * Codex 中转供应商目录 —— 由 scripts/ccswitch/gen-codex-catalog.mjs 生成，请勿手改。
 *
 * 数据源：cc-switch（farion1231/cc-switch）src/config/codexProviderPresets.ts
 * 生成时间：2026-09-17
 * 覆盖：84 个中转预设 / 112 个模型条目
 *
 * 字段：
 *   name   预设名
 *   hosts  该预设的接口主机名（匹配用户填的 baseURL 就靠它）
 *   fmt    接口格式：openai_responses（/v1/responses）或 openai_chat（/v1/chat/completions）
 *   cr     该预设显式声明的推理参数形态；**优先于按平台/模型名的推断**
 *   models 模型目录：m=模型名 ctx=上下文窗口 lv=合法 effort 档位 dl=默认档位 mod=输入模态
 */

export interface CodexCatalogModelRow {
  m: string;
  ctx?: number;
  lv?: string[];
  dl?: string;
  mod?: string[];
}

export interface CodexCatalogRow {
  name: string;
  hosts: string[];
  fmt?: "openai_responses" | "openai_chat" | "anthropic";
  cr?: {
    supportsThinking?: boolean;
    supportsEffort?: boolean;
    thinkingParam?: string;
    effortParam?: string;
    effortValueMode?: string;
    outputFormat?: string;
  };
  models?: CodexCatalogModelRow[];
}

export const CODEX_CATALOG: CodexCatalogRow[] = [
  {
    "name": "Kimi",
    "hosts": [
      "api.moonshot.cn"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "kimi-k3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ]
      },
      {
        "m": "kimi-k2.7-code",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      }
    ]
  },
  {
    "name": "Kimi For Coding",
    "hosts": [
      "api.kimi.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "kimi-for-coding",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      },
      {
        "m": "kimi-for-coding-highspeed",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      },
      {
        "m": "k3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high"
      },
      {
        "m": "k3-256k",
        "ctx": 262144,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high"
      }
    ]
  },
  {
    "name": "PackyCode",
    "hosts": [
      "www.packyapi.ai",
      "cf.api.fan",
      "slb-v1.api.fan",
      "www.packyapi.com"
    ]
  },
  {
    "name": "ZetaAPI",
    "hosts": [
      "api.zetaapi.ai"
    ]
  },
  {
    "name": "APINebula",
    "hosts": [
      "apinebula.ai"
    ],
    "fmt": "openai_responses"
  },
  {
    "name": "AICodeMirror",
    "hosts": [
      "api.aicodemirror.ai"
    ]
  },
  {
    "name": "PatewayAI",
    "hosts": [
      "api.pateway.ai"
    ]
  },
  {
    "name": "FennoAI",
    "hosts": [
      "api.fenno.ai"
    ]
  },
  {
    "name": "RunAPI",
    "hosts": [
      "runapi.host",
      "runapi.co"
    ]
  },
  {
    "name": "Shengsuanyun",
    "hosts": [
      "router.shengsuanyun.com"
    ]
  },
  {
    "name": "AIGoCode",
    "hosts": [
      "api.aigocode.app"
    ]
  },
  {
    "name": "Qiniu",
    "hosts": [
      "api.qnaigc.com",
      "api.modelink.ai"
    ]
  },
  {
    "name": "AICoding",
    "hosts": [
      "api.aicoding.inc"
    ]
  },
  {
    "name": "SubRouter",
    "hosts": [
      "subrouter.ai"
    ]
  },
  {
    "name": "APIKEY.FUN",
    "hosts": [
      "api.apikey.fan",
      "api.apikey.fun",
      "slb.apikey.fun"
    ],
    "fmt": "openai_responses"
  },
  {
    "name": "9527CODE",
    "hosts": [
      "9527.codes",
      "api.9527.codes",
      "cdn.9527.codes"
    ]
  },
  {
    "name": "Code0",
    "hosts": [
      "code0.ai"
    ]
  },
  {
    "name": "TeamoRouter",
    "hosts": [
      "api.teamorouter.cn",
      "api.teamorouter.com"
    ]
  },
  {
    "name": "PPIO",
    "hosts": [
      "api.ppio.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": false,
      "thinkingParam": "thinking",
      "effortParam": "none",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "deepseek/deepseek-v4-flash-0731",
        "ctx": 1048576,
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "ClaudeCN",
    "hosts": [
      "claudecn.top"
    ]
  },
  {
    "name": "火山 Agent Plan",
    "hosts": [
      "ark.cn-beijing.volces.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "ark-code-latest",
        "ctx": 256000,
        "lv": [
          "low",
          "medium",
          "high"
        ]
      }
    ]
  },
  {
    "name": "火山 Coding Plan",
    "hosts": [
      "ark.cn-beijing.volces.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "ark-code-latest",
        "ctx": 256000,
        "lv": [
          "low",
          "medium",
          "high"
        ]
      }
    ]
  },
  {
    "name": "BytePlus",
    "hosts": [
      "ark.ap-southeast.bytepluses.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "ark-code-latest",
        "ctx": 256000,
        "lv": [
          "low",
          "medium",
          "high"
        ]
      }
    ]
  },
  {
    "name": "Volcengine Doubao",
    "hosts": [
      "ark.cn-beijing.volces.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "doubao-seed-2-1-pro-260628",
        "ctx": 262144,
        "lv": [
          "minimal",
          "low",
          "medium",
          "high"
        ]
      }
    ]
  },
  {
    "name": "SiliconFlow",
    "hosts": [
      "api.siliconflow.cn"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "enable_thinking",
      "effortParam": "reasoning_effort",
      "effortValueMode": "deepseek",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "deepseek-ai/DeepSeek-V4-Flash",
        "ctx": 1048576,
        "lv": [
          "high",
          "max"
        ],
        "dl": "high",
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "SiliconFlow en",
    "hosts": [
      "api.siliconflow.com"
    ],
    "fmt": "openai_chat",
    "models": [
      {
        "m": "MiniMaxAI/MiniMax-M3",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      }
    ]
  },
  {
    "name": "A6API",
    "hosts": [
      "api.a6api.com"
    ]
  },
  {
    "name": "Compshare",
    "hosts": [
      "api.modelverse.cn"
    ]
  },
  {
    "name": "Compshare Coding Plan",
    "hosts": [
      "cp.compshare.cn"
    ]
  },
  {
    "name": "CCSub",
    "hosts": [
      "www.ccsub.net"
    ]
  },
  {
    "name": "SSSAiCode",
    "hosts": [
      "node-hk.sssaicodeapi.com",
      "node-hk.sssaiapi.com",
      "node-cf.sssaicodeapi.com"
    ]
  },
  {
    "name": "SoleAPI",
    "hosts": [
      "soleapi.com"
    ]
  },
  {
    "name": "Micu",
    "hosts": [
      "www.micuapi.ai"
    ]
  },
  {
    "name": "RightCode",
    "hosts": [
      "www.rightapi.ai"
    ]
  },
  {
    "name": "ETok.ai",
    "hosts": [
      "api.etok.ai"
    ]
  },
  {
    "name": "Cubence",
    "hosts": [
      "api.cubence.com",
      "api-cf.cubence.com",
      "api-dmit.cubence.com",
      "api-bwg.cubence.com"
    ]
  },
  {
    "name": "CrazyRouter",
    "hosts": [
      "cn.crazyrouter.com"
    ]
  },
  {
    "name": "DMXAPI",
    "hosts": [
      "www.dmxapi.cn"
    ]
  },
  {
    "name": "SudoCode.chat",
    "hosts": [
      "api.sudocode.chat"
    ],
    "fmt": "openai_responses"
  },
  {
    "name": "SudoCode.us",
    "hosts": [
      "sudocode.us",
      "sudocode.run"
    ],
    "fmt": "openai_responses"
  },
  {
    "name": "XycAi",
    "hosts": [
      "apicdn.xycai.us",
      "apicdn.xyc.ai"
    ]
  },
  {
    "name": "Amux",
    "hosts": [
      "api.amux.ai"
    ]
  },
  {
    "name": "AtlasCloud",
    "hosts": [
      "api.atlascloud.ai"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": false,
      "supportsEffort": false,
      "thinkingParam": "none",
      "effortParam": "none",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "zai-org/glm-5.2",
        "ctx": 1048576,
        "lv": [
          "high"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Azure OpenAI",
    "hosts": [
      "your_resource_name.openai.azure.com"
    ]
  },
  {
    "name": "DeepSeek",
    "hosts": [
      "api.deepseek.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "deepseek-v4-flash",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ]
      },
      {
        "m": "deepseek-v4-pro",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ]
      }
    ]
  },
  {
    "name": "Zhipu GLM",
    "hosts": [
      "open.bigmodel.cn"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "glm-5.3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "max",
        "mod": [
          "text"
        ]
      },
      {
        "m": "glm-5-turbo",
        "ctx": 204800,
        "lv": [
          "max"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Zhipu GLM en",
    "hosts": [
      "api.z.ai"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "glm-5.3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "max",
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Baidu Qianfan Coding Plan",
    "hosts": [
      "qianfan.baidubce.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": false,
      "thinkingParam": "thinking",
      "effortParam": "none",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "qianfan-code-latest",
        "ctx": 131072,
        "lv": [
          "none",
          "high"
        ]
      }
    ]
  },
  {
    "name": "Baidu Qianfan Token Plan",
    "hosts": [
      "qianfan.baidubce.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "effortValueMode": "deepseek",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "deepseek-v4-pro",
        "ctx": 1048576,
        "lv": [
          "none",
          "high",
          "max"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-flash",
        "ctx": 1048576,
        "lv": [
          "none",
          "high",
          "max"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-flash-0731",
        "ctx": 1048576,
        "mod": [
          "text"
        ]
      },
      {
        "m": "glm-5.2",
        "ctx": 1048576
      },
      {
        "m": "glm-5.1",
        "ctx": 198000,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "kimi-k2.6",
        "ctx": 262144
      }
    ]
  },
  {
    "name": "千问AI平台",
    "hosts": [
      "dashscope.aliyuncs.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "qwen3.8-max",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      }
    ]
  },
  {
    "name": "千问AI平台 Token Plan",
    "hosts": [
      "token-plan.cn-beijing.maas.aliyuncs.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "qwen3.8-max",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      },
      {
        "m": "qwen3.8-flash",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      }
    ]
  },
  {
    "name": "QwenCloud",
    "hosts": [
      "dashscope-intl.aliyuncs.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "qwen3.8-max",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      },
      {
        "m": "qwen3.8-flash",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      },
      {
        "m": "qwen3.7-max",
        "ctx": 1000000,
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "QwenCloud For Coding",
    "hosts": [
      "coding-intl.dashscope.aliyuncs.com"
    ],
    "fmt": "openai_chat",
    "models": [
      {
        "m": "qwen3.7-plus",
        "ctx": 1000000
      },
      {
        "m": "qwen3.6-plus",
        "ctx": 1000000
      },
      {
        "m": "qwen3-coder-plus",
        "ctx": 131072,
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "QwenCloud Token Plan",
    "hosts": [
      "token-plan.ap-southeast-1.maas.aliyuncs.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "qwen3.8-max",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      },
      {
        "m": "qwen3.8-flash",
        "ctx": 983616,
        "lv": [
          "low",
          "medium",
          "xhigh"
        ],
        "dl": "xhigh"
      },
      {
        "m": "qwen3.7-max",
        "ctx": 1000000,
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Tencent Hunyuan",
    "hosts": [
      "tokenhub.tencentmaas.com",
      "tokenhub.tencentmaas.cn"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "hy3",
        "ctx": 256000,
        "lv": [
          "low",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "hy3-preview",
        "ctx": 256000,
        "lv": [
          "low",
          "high"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Tencent Token Plan",
    "hosts": [
      "api.lkeap.cloud.tencent.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "tc-code-latest",
        "ctx": 196608,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "deepseek-v4-flash-202605",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "deepseek-v4-pro-202606",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "minimax-m2.7",
        "ctx": 200000,
        "lv": [
          "high"
        ]
      },
      {
        "m": "glm-5",
        "ctx": 200000,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5.1",
        "ctx": 200000,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5.2",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "hy3",
        "ctx": 256000,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "hy3-preview",
        "ctx": 256000,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Tencent Token Plan (Intl)",
    "hosts": [
      "tokenhub-intl.tencentcloudmaas.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "auto",
        "ctx": 196608,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5.2",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "kimi-k2.6",
        "ctx": 262144,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "deepseek-v4-pro-202606",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "deepseek-v4-flash-202605",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "minimax-m3",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      }
    ]
  },
  {
    "name": "Tencent Token Plan Enterprise Pro",
    "hosts": [
      "tokenhub.tencentmaas.com",
      "tokenhub-intl.tencentmaas.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "auto",
        "ctx": 196608,
        "lv": [
          "high"
        ]
      },
      {
        "m": "glm-5.3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high"
      },
      {
        "m": "glm-5.2",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5",
        "ctx": 200000,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5.1",
        "ctx": 200000,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5-turbo",
        "ctx": 200000,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "kimi-k2.7-code",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      },
      {
        "m": "kimi-k2.7-code-highspeed",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      },
      {
        "m": "kimi-k2.6",
        "ctx": 262144,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "minimax-m2.7",
        "ctx": 200000,
        "lv": [
          "high"
        ]
      },
      {
        "m": "minimax-m3",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "deepseek-v4-flash",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-pro",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-flash-0731",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-pro-0813",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-flash-202605",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-pro-202606",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Tencent Token Plan Enterprise Pro (Intl)",
    "hosts": [
      "tokenhub-intl.tencentcloudmaas.com",
      "tokenhub.tencentcloudmaas.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "auto",
        "ctx": 196608,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "glm-5.3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high"
      },
      {
        "m": "glm-5.2",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "minimax-m3",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ]
      },
      {
        "m": "kimi-k2.7-code",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      },
      {
        "m": "kimi-k2.7-code-highspeed",
        "ctx": 262144,
        "lv": [
          "high"
        ]
      },
      {
        "m": "deepseek-v4-flash",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-pro",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-flash-0731",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-pro-0813",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-flash-202605",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "deepseek-v4-pro-202606",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "Tencent Token Plan Enterprise Lite",
    "hosts": [
      "tokenhub.tencentmaas.com",
      "tokenhub-intl.tencentmaas.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "auto",
        "ctx": 196608,
        "lv": [
          "high"
        ]
      }
    ]
  },
  {
    "name": "Tencent Token Plan Enterprise Lite (Intl)",
    "hosts": [
      "tokenhub-intl.tencentcloudmaas.com",
      "tokenhub.tencentcloudmaas.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "thinking",
      "effortParam": "reasoning_effort",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "auto",
        "ctx": 196608,
        "lv": [
          "none",
          "high"
        ]
      }
    ]
  },
  {
    "name": "StepFun",
    "hosts": [
      "api.stepfun.com"
    ],
    "fmt": "openai_chat",
    "models": [
      {
        "m": "step-3.7-flash",
        "ctx": 262144,
        "lv": [
          "low",
          "medium",
          "high"
        ]
      },
      {
        "m": "step-3.5-flash-2603",
        "ctx": 262144,
        "lv": [
          "low",
          "high"
        ]
      },
      {
        "m": "step-3.5-flash",
        "ctx": 262144
      }
    ]
  },
  {
    "name": "StepFun en",
    "hosts": [
      "api.stepfun.ai"
    ],
    "fmt": "openai_chat",
    "models": [
      {
        "m": "step-3.7-flash",
        "ctx": 262144,
        "lv": [
          "low",
          "medium",
          "high"
        ]
      },
      {
        "m": "step-3.5-flash-2603",
        "ctx": 262144,
        "lv": [
          "low",
          "high"
        ]
      },
      {
        "m": "step-3.5-flash",
        "ctx": 262144
      }
    ]
  },
  {
    "name": "ModelScope",
    "hosts": [
      "api-inference.modelscope.cn"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": false,
      "thinkingParam": "enable_thinking",
      "effortParam": "none",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "ZhipuAI/GLM-5.2",
        "ctx": 200000
      }
    ]
  },
  {
    "name": "Longcat",
    "hosts": [
      "api.longcat.chat"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "LongCat-2.0",
        "ctx": 1048576,
        "lv": [
          "high"
        ]
      }
    ]
  },
  {
    "name": "MiniMax",
    "hosts": [
      "api.minimaxi.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "MiniMax-M3",
        "ctx": 1000000,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "MiniMax en",
    "hosts": [
      "api.minimax.io"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "MiniMax-M3",
        "ctx": 1000000,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "BaiLing",
    "hosts": [
      "api.tbox.cn"
    ],
    "fmt": "openai_chat",
    "models": [
      {
        "m": "Ling-2.6-1T",
        "ctx": 262144
      }
    ]
  },
  {
    "name": "Xiaomi MiMo",
    "hosts": [
      "api.xiaomimimo.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "mimo-v2.5-pro",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "mimo-v2.5",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "Xiaomi MiMo Token Plan (China)",
    "hosts": [
      "token-plan-cn.xiaomimimo.com"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "mimo-v2.5-pro",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text"
        ]
      },
      {
        "m": "mimo-v2.5",
        "ctx": 1048576,
        "lv": [
          "none",
          "high"
        ],
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "Novita AI",
    "hosts": [
      "api.novita.ai"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": false,
      "supportsEffort": false,
      "thinkingParam": "none",
      "effortParam": "none",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "zai-org/glm-5.3",
        "ctx": 1048576,
        "lv": [
          "high"
        ],
        "mod": [
          "text"
        ]
      }
    ]
  },
  {
    "name": "xAI (Grok)",
    "hosts": [
      "api.x.ai"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "grok-4.5",
        "ctx": 500000,
        "lv": [
          "low",
          "medium",
          "high",
          "xhigh"
        ],
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "xAI (Grok) OAuth",
    "hosts": [
      "api.x.ai"
    ],
    "fmt": "openai_responses",
    "models": [
      {
        "m": "grok-4.5",
        "ctx": 500000,
        "lv": [
          "low",
          "medium",
          "high",
          "xhigh"
        ],
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "Nvidia",
    "hosts": [
      "integrate.api.nvidia.com"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": false,
      "supportsEffort": true,
      "thinkingParam": "none",
      "effortParam": "reasoning_effort",
      "effortValueMode": "passthrough",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "moonshotai/kimi-k3",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high",
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "OpenCode Go",
    "hosts": [
      "opencode.ai"
    ],
    "fmt": "openai_chat",
    "cr": {
      "supportsThinking": true,
      "supportsEffort": true,
      "thinkingParam": "none",
      "effortParam": "reasoning_effort",
      "effortValueMode": "zen",
      "outputFormat": "reasoning_content"
    },
    "models": [
      {
        "m": "glm-5.3",
        "ctx": 1000000,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high",
        "mod": [
          "text"
        ]
      },
      {
        "m": "glm-5.3-flash",
        "ctx": 1000000,
        "lv": [
          "low",
          "high",
          "max"
        ],
        "dl": "high",
        "mod": [
          "text",
          "image"
        ]
      },
      {
        "m": "kimi-k3",
        "ctx": 1048576,
        "lv": [
          "max"
        ],
        "mod": [
          "text",
          "image"
        ]
      },
      {
        "m": "deepseek-v4-pro",
        "ctx": 1048576,
        "lv": [
          "high",
          "max"
        ]
      },
      {
        "m": "deepseek-v4-flash",
        "ctx": 1048576,
        "lv": [
          "low",
          "high",
          "max"
        ]
      },
      {
        "m": "mimo-v2.5-pro",
        "ctx": 1048576
      }
    ]
  },
  {
    "name": "AiHubMix",
    "hosts": [
      "aihubmix.com",
      "api.aihubmix.com"
    ]
  },
  {
    "name": "CherryIN",
    "hosts": [
      "open.cherryin.net"
    ]
  },
  {
    "name": "RelaxyCode",
    "hosts": [
      "www.relaxycode.com"
    ]
  },
  {
    "name": "E-FlowCode",
    "hosts": [
      "e-flowcode.cc"
    ]
  },
  {
    "name": "PIPELLM",
    "hosts": [
      "cc-api.pipellm.ai"
    ]
  },
  {
    "name": "OpenRouter",
    "hosts": [
      "openrouter.ai"
    ]
  },
  {
    "name": "TheRouter",
    "hosts": [
      "api.therouter.ai"
    ]
  },
  {
    "name": "JieKou AI",
    "hosts": [
      "api.jiekou.ai"
    ],
    "fmt": "openai_chat",
    "models": [
      {
        "m": "claude-fable-5",
        "ctx": 1000000,
        "mod": [
          "text",
          "image"
        ]
      }
    ]
  },
  {
    "name": "AICodeWith",
    "hosts": [
      "api.aicodewith.ai"
    ]
  }
];
