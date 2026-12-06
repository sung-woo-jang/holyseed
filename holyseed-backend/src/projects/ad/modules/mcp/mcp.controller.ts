import { Controller, Delete, Get, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Public } from '@common/decorators';
import { McpService } from './mcp.service';

/**
 * Streamable HTTP MCP 엔드포인트 (stateless — POST만 사용).
 * 인증: URL 경로 시크릿 (claude.ai 커스텀 커넥터가 헤더를 못 넣으므로).
 */
@ApiExcludeController()
@Controller('ad/mcp')
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  @Post(':token')
  @Public()
  async handle(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    const user = await this.mcpService.resolveUserByToken(token);
    if (!user) {
      throw new NotFoundException();
    }

    // 요청마다 새 서버/트랜스포트 (세션리스)
    const server = this.mcpService.createServer(user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

    res.on('close', () => {
      transport.close();
      server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  /**
   * 세션리스 서버라 SSE 스트림(GET)·세션 종료(DELETE)는 지원하지 않는다.
   * Streamable HTTP 표준대로 405 + Allow: POST 로 알려서 클라이언트가 POST만 쓰게 한다.
   * (DELETE는 프로토콜 표준 요청에 405만 돌려주는 용도 — 데이터 삭제 API 아님)
   */
  @Get(':token')
  @Public()
  async rejectGet(@Param('token') token: string, @Res() res: Response) {
    return this.methodNotAllowed(token, res);
  }

  @Delete(':token')
  @Public()
  async rejectDelete(@Param('token') token: string, @Res() res: Response) {
    return this.methodNotAllowed(token, res);
  }

  private async methodNotAllowed(token: string, res: Response) {
    if (!(await this.mcpService.resolveUserByToken(token))) {
      throw new NotFoundException();
    }
    res
      .status(405)
      .set('Allow', 'POST')
      .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  }
}
